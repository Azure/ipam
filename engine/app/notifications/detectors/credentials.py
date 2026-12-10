"""
Engine credentials detector.

Reports when Azure IPAM can't reach Azure as itself: its client secret has
expired, isn't valid or isn't configured, its service principal is missing,
Conditional Access blocks it, it has lost its Reader role, or it can't reach
Azure at all. Also reports when it can't access Azure on behalf of its users
because its admin consent is missing.

It makes no calls of its own. It reads what ``app.engine_access`` has recorded
from the engine's real sign-ins and Resource Graph queries, which the
reservation job alone makes every minute. A deleted app registration, a
deactivated one or a disabled service principal isn't reported here, because
Microsoft Entra ID then issues no tokens for Azure IPAM, so nobody can sign in
to it to see a notification; those are logged and returned in error responses
instead. A missing service principal is reported, as Microsoft Entra ID still
issues tokens to the clients Azure IPAM pre-authorizes, Azure CLI and Azure
PowerShell, so API callers can read it.

Missing admin consent only shows when Azure IPAM accesses Azure on behalf of a
user who isn't an Azure IPAM administrator, which nothing does in the
background. Once seen, it's reported until such a request succeeds or Azure IPAM
restarts.
"""

from app import engine_access
from app.notifications.models import Notification, NotificationAction

DOCS_URL = "https://azure.github.io/ipam/#"
TROUBLESHOOTING_URL = f"{DOCS_URL}/troubleshooting/README"
ROTATE_URL = f"{DOCS_URL}/maintenance/README?id=rotate-the-secret"
REASON = "Until it's fixed, Azure resources won't load and address space can't be checked or reserved."

# cause -> (notification id, title, message, troubleshooting anchor, [extra links])
_NOTIFICATIONS = {
    "secretExpired": (
        "engine-secret-expired",
        "Azure IPAM's client secret has expired",
        f"""
            Azure IPAM can't sign in to Azure because its client secret has expired. An administrator needs to
            rotate it. {REASON}
        """,
        "aadsts7000222-engine-secret-expired",
        [("rotate-secret", "How to rotate the secret", ROTATE_URL)],
    ),
    "secretInvalid": (
        "engine-secret-invalid",
        "Azure IPAM's client secret isn't valid",
        f"""
            Azure IPAM can't sign in to Azure because the client secret it's using isn't valid. An administrator
            needs to check it. {REASON}
        """,
        "aadsts7000215-engine-secret-invalid",
        [],
    ),
    "servicePrincipalMissing": (
        "engine-service-principal-missing",
        "Azure IPAM's service principal is missing",
        f"""
            Azure IPAM can't sign in to Azure because its service principal is missing from the tenant. An
            administrator needs to restore it, or create a new one if it was permanently deleted. {REASON}
        """,
        "aadsts7000229-engine-service-principal-missing",
        [],
    ),
    "secretUnresolved": (
        "engine-secret-not-configured",
        "Azure IPAM's client secret isn't configured",
        f"""
            Azure IPAM can't sign in to Azure because the Key Vault reference for its client secret couldn't be
            resolved. {REASON}
        """,
        "key-vault-reference-not-resolved-app-service",
        [],
    ),
    "secretMissing": (
        "engine-secret-not-configured",
        "Azure IPAM's client secret isn't configured",
        f"""
            Azure IPAM can't sign in to Azure because its client secret isn't configured. {REASON}
        """,
        None,
        [],
    ),
    "blockedConditionalAccess": (
        "engine-blocked-conditional-access",
        "Conditional Access is blocking Azure IPAM",
        f"""
            A Conditional Access policy is blocking Azure IPAM from signing in to Azure. An administrator needs
            to review the policy. {REASON}
        """,
        "aadsts53003-engine-blocked-by-conditional-access",
        [],
    ),
    "consentMissing": (
        "engine-consent-missing",
        "Azure IPAM's admin consent is missing",
        """
            Azure IPAM can't access Azure on behalf of its users because its admin consent is missing. An
            administrator needs to grant admin consent to the Engine application. Until it's fixed, users who
            aren't Azure IPAM administrators won't see their Azure resources.
        """,
        "aadsts65001-engine-consent-missing",
        [],
    ),
    "noAzureAccess": (
        "engine-no-azure-access",
        "Azure IPAM doesn't have access to Azure",
        f"""
            Azure IPAM doesn't have permission to read Azure resources. An administrator needs to restore its
            Reader role. {REASON}
        """,
        "access-denied-engine-reader-role",
        [],
    ),
    "entraUnreachable": (
        "engine-azure-unreachable",
        "Azure IPAM can't reach Azure",
        f"""
            Azure IPAM hasn't been able to reach Microsoft Entra ID for several minutes. {REASON}
        """,
        "timeouts-reaching-azure-network",
        [],
    ),
    "armUnreachable": (
        "engine-azure-unreachable",
        "Azure IPAM can't reach Azure",
        f"""
            Azure IPAM hasn't been able to reach Azure Resource Manager for several minutes. {REASON}
        """,
        "timeouts-reaching-azure-network",
        [],
    ),
    "signInFailed": (
        "engine-sign-in-failed",
        "Azure IPAM can't sign in to Azure",
        f"""
            Azure IPAM can't sign in to Azure. {REASON}
        """,
        None,
        [],
    ),
}


async def detect():
    problem = engine_access.current_problem_logged()

    if problem is None or problem.cause not in _NOTIFICATIONS:
        return []

    notification_id, title, message, anchor, extra_links = _NOTIFICATIONS[problem.cause]

    if problem.code:
        message = f"{message} (Error {problem.code})"

    troubleshooting = f"{TROUBLESHOOTING_URL}?id={anchor}" if anchor else TROUBLESHOOTING_URL

    actions = [
        NotificationAction(id="troubleshoot", label="View troubleshooting steps", kind="link", href=troubleshooting),
        *(NotificationAction(id=link_id, label=label, kind="link", href=href) for link_id, label, href in extra_links),
    ]

    return [
        Notification(
            id=notification_id,
            severity="critical",
            audience="all",
            category="Azure Access",
            title=title,
            message=message,
            dismissible=False,
            data={"cause": problem.cause, "code": problem.code} if problem.code else {"cause": problem.cause},
            actions=actions,
        )
    ]
