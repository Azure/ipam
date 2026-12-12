"""Schema compatibility gate + production-slot convergence for the Azure IPAM engine."""

from app.schema.convergence import (
    CompatibilityResult,
    UpgradeState,
    UpgradeStatus,
    check_compatibility,
    read_upgrade_status,
    run_upgrade,
    upgrade_status,
)

__all__ = [
    "CompatibilityResult",
    "UpgradeState",
    "UpgradeStatus",
    "check_compatibility",
    "read_upgrade_status",
    "run_upgrade",
    "upgrade_status",
]
