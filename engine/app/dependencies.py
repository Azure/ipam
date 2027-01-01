import asyncio
import json
import random
import time

import aiohttp
import jwt
from cryptography.hazmat.primitives import serialization
from fastapi import Depends, HTTPException, Security
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.config_check import check_token_settings
from app.globals import globals
from app.logs.logs import ipam_logger as logger
from app.models import Error
from app.routers.common.cosmos import cosmos_query

# The OpenAPI spec requires that an `Authorization` header declared as a normal
# parameter be ignored, so the token has to be advertised as a security scheme for
# the Swagger UI "Authorize" button to attach it. `auto_error=False` stops it
# raising its own error, so `get_token_auth_header` decides how a missing token
# is reported.
ipam_security = HTTPBearer(
    scheme_name = "IPAM Token",
    # Rendered as Markdown by the Swagger UI, so blank lines produce real
    # paragraphs and links pick up target="_blank" rel="noopener noreferrer".
    description = (
        "Azure IPAM access token.<br><br>"
        "Retrieve one from the Azure IPAM UI by selecting **Token** in the user avatar menu, "
        "or see the [API documentation]"
        "(https://azure.github.io/ipam/#/api/README?id=obtaining-an-access-token).<br><br>"
        "Paste the raw token value below, the 'Bearer' prefix is added for you.<br><br>"
    ),
    auto_error = False
)

# Documents the failure modes of the scheme above. Attached to every router that
# enforces authentication, so Swagger stops reporting these as "Undocumented".
# The shape is {"error": ...} because the global exception handler in main.py
# overrides FastAPI's default {"detail": ...} body.
UNAUTHORIZED = {
    401: {
        "model": Error,
        "description": "Access token is missing, malformed, expired, or otherwise invalid."
    },
    500: {
        "model": Error,
        "description": "Access tokens can't be validated because a setting Azure IPAM needs to validate them is missing or couldn't be read. Azure IPAM's log names the setting."
    },
    503: {
        "model": Error,
        "description": "Access tokens can't be validated because Microsoft Entra ID's signing keys couldn't be retrieved. Retry after the number of seconds in the Retry-After header."
    }
}

# The 403 counterpart, attached by the OpenAPI generator rather than by routers.
# It is a raw OpenAPI response object, not the `{status: {"model": ...}}` form used
# above, because it is injected into the finished document: FastAPI only resolves
# "model" into a schema reference while it is building the document, so that key
# would survive verbatim and produce invalid JSON.
ADMIN_FORBIDDEN = {
    "description": "Caller is authenticated but is not an Azure IPAM administrator.",
    "content": {
        "application/json": {
            "schema": {"$ref": "#/components/schemas/Error"}
        }
    }
}


_session = None

_JWKS_MAX_ATTEMPTS = 5
_JWKS_RETRY_STATUSES = (500, 502, 503, 504)
_JWKS_FETCH_TIMEOUT = 10          # per attempt; the document is small and normally returns in well under a second

_JWKS_REFRESH_INTERVAL = 3600     # soft deadline; keys are re-fetched in the background past this
_JWKS_REFRESH_JITTER = 300        # spreads refreshes so instances started together don't sync up
_JWKS_MAX_STALE = 86400           # hard deadline; cached keys are unusable past this
_JWKS_MIN_FETCH_INTERVAL = 300    # floor between fetch attempts while usable keys are cached, incl. unknown-kid refreshes
_JWKS_EMPTY_FETCH_INTERVAL = 10   # floor between fetch attempts while none are, also sent as Retry-After

_jwks_keys = {}
_jwks_refresh_after = 0.0
_jwks_expires_after = 0.0
_jwks_attempted_at = None
_jwks_lock = asyncio.Lock()
# Held so the event loop, which only keeps a weak reference, can't discard a running refresh
_jwks_refresh_task = None

class SigningKeysUnavailable(Exception):
    """No usable signing keys are cached, and none could be fetched."""

async def _fetch_jwks_keys():
    global _session

    # aiohttp verifies against the OS trust store, so sovereign cloud roots injected
    # by WEBSITES_INCLUDE_CLOUD_CERTS are honored. `requests` uses the bundled certifi
    # roots instead and cannot validate those endpoints.
    if _session is None or _session.closed:
        _session = aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=_JWKS_FETCH_TIMEOUT))

    key_url = "https://" + globals.AUTHORITY_HOST + "/" + globals.TENANT_ID + "/discovery/v2.0/keys"

    for attempt in range(_JWKS_MAX_ATTEMPTS):
        final_attempt = attempt == _JWKS_MAX_ATTEMPTS - 1

        try:
            async with _session.get(key_url) as resp:
                if final_attempt or resp.status not in _JWKS_RETRY_STATUSES:
                    resp.raise_for_status()

                    # Sovereign clouds may label the response 'application/jwk-set+json'
                    return await resp.json(content_type=None)
        except aiohttp.ClientConnectionError as e:
            # DNS failures, refused or reset connections and disconnects fail fast and are
            # often transient. A timeout has already spent the whole attempt, so retrying
            # it would only keep a waiting request waiting longer.
            if final_attempt or isinstance(e, TimeoutError):
                raise

        await asyncio.sleep(0.1 * (2 ** attempt))

async def close_jwks_session():
    if _session is not None and not _session.closed:
        await _session.close()

def _jwk_to_pem(key):
    rsa_key = {
        "kty": key["kty"],
        "kid": key["kid"],
        "use": key.get("use", "sig"),
        "n": key["n"],
        "e": key["e"]
    }

    public_key = jwt.algorithms.RSAAlgorithm.from_jwk(json.dumps(rsa_key))

    return public_key.public_bytes(
        encoding = serialization.Encoding.PEM,
        format = serialization.PublicFormat.SubjectPublicKeyInfo
    )

async def _refresh_jwks_cache():
    """Fetch and rebuild the signing key cache. Caller must hold _jwks_lock."""

    global _jwks_keys, _jwks_refresh_after, _jwks_expires_after, _jwks_attempted_at

    # Recorded before the fetch so a failing endpoint still throttles the next attempt
    _jwks_attempted_at = time.monotonic()

    jwks = await _fetch_jwks_keys()

    keys = {}

    for key in jwks.get("keys", []):
        if key.get("kty") != "RSA":
            continue

        try:
            keys[key["kid"]] = _jwk_to_pem(key)
        except Exception as e:
            logger.warning("Skipping unusable signing key {}: {}".format(key.get("kid"), e))

    if not keys:
        raise ValueError("JWKS response contained no usable RSA signing keys.")

    now = time.monotonic()

    # Replaced wholesale rather than mutated, so readers on the lock-free path always
    # observe a complete key set
    _jwks_keys = keys
    _jwks_refresh_after = now + _JWKS_REFRESH_INTERVAL + random.uniform(-_JWKS_REFRESH_JITTER, _JWKS_REFRESH_JITTER)
    _jwks_expires_after = now + _JWKS_MAX_STALE

def _keys_usable():
    return bool(_jwks_keys) and time.monotonic() < _jwks_expires_after

def _fetch_throttled():
    # A short floor while no usable keys are cached, so a failed fetch after a restart is
    # retried within seconds, without every queued request repeating the attempt in turn
    floor = _JWKS_MIN_FETCH_INTERVAL if _keys_usable() else _JWKS_EMPTY_FETCH_INTERVAL
    last_attempt = _jwks_attempted_at

    return last_attempt is not None and (time.monotonic() - last_attempt) < floor

async def _refresh_jwks_cache_logged():
    """Refresh the signing key cache, logging rather than raising a failure."""

    async with _jwks_lock:
        # Another request or refresh may have fetched while this one waited for the lock
        if _keys_usable() and time.monotonic() < _jwks_refresh_after:
            return

        if _fetch_throttled():
            return

        try:
            await _refresh_jwks_cache()
        except Exception as e:
            logger.warning(f"Unable to refresh signing keys: {e}")

def _start_background_refresh():
    global _jwks_refresh_task

    if _jwks_refresh_task is None or _jwks_refresh_task.done():
        _jwks_refresh_task = asyncio.create_task(_refresh_jwks_cache_logged())

async def prefetch_signing_keys():
    """Populate the signing key cache at startup, so the first request doesn't wait for it."""

    await _refresh_jwks_cache_logged()

async def get_signing_key(kid):
    """Return the PEM public key for `kid`, or None if the tenant doesn't publish it."""

    # Cached keys are served without waiting, and an overdue refresh runs in the background
    if kid in _jwks_keys and _keys_usable():
        if time.monotonic() >= _jwks_refresh_after and not _fetch_throttled():
            _start_background_refresh()

        return _jwks_keys[kid]

    # Nothing usable is cached, or the token names a key that isn't, so the request
    # has to wait for a fetch
    async with _jwks_lock:
        # A concurrent request may have refreshed while this one waited for the lock
        if kid in _jwks_keys and _keys_usable():
            return _jwks_keys[kid]

        if not _fetch_throttled():
            try:
                await _refresh_jwks_cache()
            except Exception as e:
                logger.warning(f"Unable to refresh signing keys: {e}")

        if not _keys_usable():
            raise SigningKeysUnavailable()

        return _jwks_keys.get(kid)

def _invalid_token(detail):
    # RFC 9110 requires a challenge on every 401, and RFC 6750 marks a rejected token as `invalid_token`.
    return HTTPException(status_code=401, detail=detail, headers={"WWW-Authenticate": 'Bearer error="invalid_token"'})

async def get_token_auth_header(
    credentials: HTTPAuthorizationCredentials | None = Security(ipam_security)
) -> str:
    """The caller's bearer token, as parsed by the security scheme that documents it."""

    # The scheme returns None for a missing header, another scheme or an empty token. A request
    # without a token gets no error details in its challenge (RFC 6750), and isn't logged.
    # Surrounding whitespace is trimmed from the token, as the ASP.NET Core JWT handler does.
    token = credentials.credentials.strip() if credentials else ""

    if not token:
        raise HTTPException(
            status_code=401,
            detail="Authorization header is missing or isn't a bearer token.",
            headers={"WWW-Authenticate": "Bearer"}
        )

    return token

async def validate_token(token: str = Depends(get_token_auth_header)):
    # Checked once a token has been sent, and before signing keys are fetched for the tenant
    # these settings name, the order the ASP.NET Core JWT handler follows.
    settings = check_token_settings()

    if not settings.ok:
        logger.error("Azure IPAM is unable to validate access tokens: {}", settings.message)
        raise HTTPException(
            status_code=500,
            detail="Azure IPAM is unable to validate access tokens due to a configuration issue. Please contact your administrator."
        )

    try:
        unverified_header = jwt.get_unverified_header(token)
        rsa_pem_key_bytes = await get_signing_key(unverified_header.get("kid"))
    except SigningKeysUnavailable:
        logger.error("Unable to validate access tokens, no usable signing keys could be retrieved from Microsoft Entra ID.")
        raise HTTPException(
            status_code=503,
            detail="Azure IPAM can't validate access tokens right now. Try again shortly.",
            headers={"Retry-After": str(_JWKS_EMPTY_FETCH_INTERVAL)}
        )
    except jwt.InvalidTokenError as e:
        # The caller's token, not a fault of Azure IPAM's, so logged at info as ASP.NET Core does.
        logger.info("Unable to parse authorization token: {}", e)
        raise _invalid_token("Unable to parse authorization token.")
    except Exception as e:
        logger.error("Unable to parse authorization token: {!r}", e)
        raise _invalid_token("Unable to parse authorization token.")

    try:
        token_version = int(jwt.decode(token, options={"verify_signature": False})["ver"].split(".")[0])
    except Exception:
        raise _invalid_token("Unable to decode token version.")

    if token_version == 1:
        logger.info("Microsoft Identity v1.0 access tokens are not supported, see https://learn.microsoft.com/entra/identity-platform/access-tokens#token-formats")
        raise _invalid_token("Microsoft Identity v1.0 access tokens are not supported.")

    if rsa_pem_key_bytes:
        try:
            payload = jwt.decode(
                token,
                key=rsa_pem_key_bytes,
                verify=True,
                algorithms=["RS256"],
                audience=globals.CLIENT_ID,
                issuer="https://" + globals.AUTHORITY_HOST + "/" + globals.TENANT_ID + "/v2.0"
            )
        except jwt.ExpiredSignatureError:
            raise _invalid_token("Token has expired.")
        except (jwt.MissingRequiredClaimError, jwt.InvalidAudienceError, jwt.InvalidIssuerError):
            raise _invalid_token("Incorrect token claims, please check the audience and issuer.")
        except jwt.InvalidSignatureError:
            raise _invalid_token("Invalid token signature.")
        except Exception:
            raise _invalid_token("Unable to decode authorization token.")
    else:
        raise _invalid_token("Unable to find appropriate signing key.")

    return payload

def in_setup_mode(admins: list[dict]) -> bool:
    """Whether IPAM is in setup mode: no admins are designated yet, so every user is one."""

    return not admins

def resolve_admin(user_id: str, admins: list[dict]) -> bool:
    """Whether a user is an IPAM admin. In setup mode, everyone is."""

    return in_setup_mode(admins) or any(admin['id'] == user_id for admin in admins)

async def check_admin(payload: dict = Depends(validate_token)) -> bool:
    """Resolve whether the caller is an IPAM admin."""

    user_oid = payload['oid']
    user_tid = payload['tid']

    admin_query = await cosmos_query("SELECT * FROM c WHERE c.type = 'admin'", user_tid)

    admins = admin_query[0]['admins'] if admin_query else []

    return resolve_admin(user_oid, admins)

# Router-level gate. Resolving `check_admin` runs the whole chain (bearer scheme,
# token validation, admin lookup), so declaring this alone protects a router.
async def api_auth_checks(is_admin: bool = Depends(check_admin)) -> bool:
    return is_admin

async def get_tenant_id(payload: dict = Depends(validate_token)) -> str:
    return payload['tid']
