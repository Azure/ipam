"""
Azure IPAM version parsing, following Semantic Versioning 2.0.

A pre-release such as ``4.0.0-beta`` orders before ``4.0.0``, as ``update.ps1``
orders it, so a deployment running a pre-release is told when its release is
published, and is never switched to an image older than itself.
"""

from semver import Version


def parse_version(text):
    """
    Parse a version, optionally ``v``-prefixed, into a ``semver.Version``, or None if it
    isn't one. A missing minor or patch number counts as 0.
    """

    if not text:
        return None

    try:
        return Version.parse(str(text).strip().lstrip("vV"), optional_minor_and_patch=True)
    except (TypeError, ValueError):
        return None
