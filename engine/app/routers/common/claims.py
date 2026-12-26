"""
Claims read from a caller's bearer token.

These decode the token without verifying it, so only pass a token that has already
been validated, as ``validate_token`` in ``app.dependencies`` does for every route.
"""

from typing import Any

import jwt


def _unverified_claims(token: str) -> dict[str, Any]:
    return jwt.decode(token, options={"verify_signature": False})


def get_tenant_from_jwt(token: str) -> str:
    """Return the tenant ID (``tid`` claim) from the given JWT."""

    return _unverified_claims(token)["tid"]


def get_username_from_jwt(token: str) -> str:
    """Return the caller's username from a JWT, falling back to ``spn:<oid>`` for service principals."""

    claims = _unverified_claims(token)

    if "preferred_username" in claims:
        return claims["preferred_username"]

    return f"spn:{claims['oid']}"


def get_user_id_from_jwt(token: str) -> str:
    """Return the caller's object ID (``oid`` claim) from the given JWT."""

    return _unverified_claims(token)["oid"]


def is_app_only_token(token: str) -> bool:
    """Return whether a JWT was issued to an application rather than a user.

    Only user tokens carry the ``scp`` claim. App-only tokens can't be exchanged through the
    on-behalf-of flow, so callers use this to avoid attempting an exchange that can't succeed.
    """

    return "scp" not in _unverified_claims(token)
