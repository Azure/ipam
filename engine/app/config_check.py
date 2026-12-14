"""
Whether the engine's settings are present and resolved, checked without any network calls.

Settings are reported by the names they have in App Service, never with their values.
"""

import os
from dataclasses import dataclass

from app.globals import KEY_VAULT_REFERENCE_PREFIX, globals
from app.logs.logs import ipam_logger as logger

# Settings the engine can't work without, by App Service name, each mapped to the
# property that reads it, which also accepts the engine's own alias for it.
REQUIRED_SETTINGS = {
    "COSMOS_URL": "COSMOS_URL",
    "TENANT_ID": "TENANT_ID",
    "ENGINE_APP_ID": "CLIENT_ID",
    "ENGINE_APP_SECRET": "CLIENT_SECRET",
}

# The required settings token validation reads, so a subset of what check_config() covers.
TOKEN_SETTINGS = ("TENANT_ID", "ENGINE_APP_ID")

# App Service provides each app setting twice, under its own name and with this prefix.
APP_SETTING_PREFIX = "APPSETTING_"

# The result log_config_check() last logged.
_logged = None


@dataclass(frozen=True)
class ConfigCheck:
    """The settings that are missing, and those whose Key Vault reference didn't resolve."""

    missing: tuple[str, ...] = ()
    unresolved: tuple[str, ...] = ()

    @property
    def ok(self):
        return not self.missing and not self.unresolved

    @property
    def message(self):
        problems = []

        if self.missing:
            problems.append("Missing required settings: " + ", ".join(self.missing) + ".")

        if self.unresolved:
            problems.append("Unresolved Key Vault references: " + ", ".join(self.unresolved) + ".")

        return " ".join(problems)


def check_config():
    """Check that required settings are present and every Key Vault reference resolved."""

    missing = [name for name, prop in REQUIRED_SETTINGS.items() if not getattr(globals, prop)]

    # Cosmos DB auth needs either a managed identity or an account key.
    if not globals.MANAGED_IDENTITY_ID and not globals.COSMOS_KEY:
        missing.append("MANAGED_IDENTITY_ID|COSMOS_KEY")

    # Every app setting is checked, not just the required ones, so none is overlooked.
    unresolved = sorted(
        name for name, value in os.environ.items()
        if value.startswith(KEY_VAULT_REFERENCE_PREFIX) and not _app_service_copy(name, value)
    )

    return ConfigCheck(missing=tuple(missing), unresolved=tuple(unresolved))


def _app_service_copy(name, value):
    """Whether a variable is the copy of an app setting App Service also provides, prefixed APPSETTING_."""

    original = name.removeprefix(APP_SETTING_PREFIX)

    return original != name and os.environ.get(original) == value


def check_token_settings():
    """Check that the settings token validation reads are present and resolved."""

    missing = []
    unresolved = []

    for name in TOKEN_SETTINGS:
        value = getattr(globals, REQUIRED_SETTINGS[name])

        if not value:
            missing.append(name)
        elif value.startswith(KEY_VAULT_REFERENCE_PREFIX):
            unresolved.append(name)

    return ConfigCheck(missing=tuple(missing), unresolved=tuple(sorted(unresolved)))


def log_config_check():
    """Run the config check and log its result, unless it's the result last logged."""

    global _logged

    result = check_config()

    # Function Apps retry startup on every request until it succeeds, so an unchanged result isn't repeated.
    if result == _logged:
        return result

    if result.ok:
        logger.info("Azure IPAM's configuration check passed: every required setting is present.")
    else:
        logger.error("Azure IPAM's configuration check failed: {}", result.message)

    _logged = result

    return result
