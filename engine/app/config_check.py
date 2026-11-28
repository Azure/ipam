"""
Whether the engine's settings are present and resolved, checked without any network calls.

Settings are reported by the names they have in App Service, never with their values.
"""

import os
from dataclasses import dataclass

from app.globals import KEY_VAULT_REFERENCE_PREFIX, globals

# Settings the engine can't work without, by App Service name, each mapped to the
# property that reads it, which also accepts the engine's own alias for it.
REQUIRED_SETTINGS = {
    "COSMOS_URL": "COSMOS_URL",
    "TENANT_ID": "TENANT_ID",
    "ENGINE_APP_ID": "CLIENT_ID",
    "ENGINE_APP_SECRET": "CLIENT_SECRET",
}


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
    unresolved = sorted(name for name, value in os.environ.items() if value.startswith(KEY_VAULT_REFERENCE_PREFIX))

    return ConfigCheck(missing=tuple(missing), unresolved=tuple(unresolved))
