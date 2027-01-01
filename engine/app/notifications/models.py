"""
Notification framework models.

A *notification* is a fact about the deployment that a human, an IaC pipeline,
or the Azure IPAM UI can read and act on. The shape is deliberately serializable
and self-describing so an API-only consumer gets everything it needs without the
UI, while the UI can override presentation by the stable ``id``.

The same shape is intended to be produced by future *remote* notification
providers (a hosted feed fetched periodically). For security, remotely-authored
notifications will be constrained to informational / link actions only; only
local (in-code) detectors may emit actionable ``resolve`` remediations.

A notification with an ``admin`` audience is only returned to callers who hold
``notifications/read/all``.
"""

import re
from datetime import UTC, datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator

from app.models import Timestamp

Severity = Literal["critical", "warning", "information"]
Audience = Literal["all", "admin"]
ActionKind = Literal["resolve", "link", "navigate"]

# A blank line, possibly holding indentation, separates paragraphs.
_PARAGRAPH_BREAK = re.compile(r"\n\s*\n")


class NotificationAction(BaseModel):
    """
    A single action a consumer can take for a notification.

    * ``resolve``  — a server-owned remediation. The client POSTs to ``href``
                     (``method`` = POST) to trigger it; the backend holds all the
                     logic. ``causesRestart`` tells the UI to raise the restart
                     gate, and ``requiresAdmin`` (also enforced server-side) lets
                     the UI disable the control early for non-admins. ``confirm``
                     is set for a remediation the user must confirm, such as one
                     that can't be undone, to the text a client shows them before
                     making the request, and ``confirmLabel`` names the button that confirms
                     it, when it differs from ``label``.
    * ``link``     — an external reference (documentation / manual remediation).
    * ``navigate`` — an in-app route (UI convenience only).
    """

    id: str
    label: str
    kind: ActionKind

    # Fields that don't apply to an action's kind are null.
    # resolve / link
    method: str | None = None
    href: str | None = None
    causesRestart: bool = False
    requiresAdmin: bool = False
    confirm: str | None = None
    confirmLabel: str | None = None

    # navigate
    to: str | None = None


class AffectedItem(BaseModel):
    """
    An item in the address plan that a notification concerns: a line describing it, and where it is. Fields
    that don't apply to its type are null.
    """

    description: str
    # reservations stands for every affected Reservation in a Block, as their IDs are only visible to their
    # creator and administrators
    type: Literal["block", "externalNetwork", "externalSubnet", "endpoint", "reservations"]
    space: str
    block: str | None = None
    externalNetwork: str | None = None
    externalSubnet: str | None = None
    endpoint: str | None = None
    # The item's CIDR or IP address
    address: str | None = None


class Notification(BaseModel):
    """A single, self-describing notification about the deployment."""

    id: str
    severity: Severity
    audience: Audience = "all"
    category: str
    title: str
    message: str
    dismissible: bool = True
    # The items the notification concerns, for a client to list apart from the message
    affectedItems: list[AffectedItem] | None = None
    data: dict | None = None
    actions: list[NotificationAction] = []

    # Detectors write every message as a triple-quoted string and every title as a single-line string (see
    # "Notification Detectors" in the Conventions documentation). The title is collapsed onto one line and each
    # paragraph of the message is joined into one, so source line breaks and indentation never reach the reader.
    # A blank line separates paragraphs. (A comment rather than the docstring, which is published as the schema.)
    @field_validator("title")
    @classmethod
    def _single_line(cls, value: str) -> str:
        return " ".join(value.split())

    @field_validator("message")
    @classmethod
    def _paragraphs(cls, value: str) -> str:
        paragraphs = (" ".join(paragraph.split()) for paragraph in _PARAGRAPH_BREAK.split(value))

        return "\n\n".join(paragraph for paragraph in paragraphs if paragraph)


class NotificationList(BaseModel):
    """Envelope returned by ``GET /api/notifications``."""

    notifications: list[Notification] = []
    # When the oldest included result was produced. Null when no detector has succeeded yet.
    checkedAt: Timestamp | None = None


class NotificationActionResult(BaseModel):
    """The outcome of a notification remediation."""

    status: Literal["accepted", "completed"] = Field(
        description="`completed` when the remediation is complete, or `accepted` when it was applied and completes after Azure IPAM restarts."
    )
    detail: str
    # Together, these tell a client when a remediation that restarts the service has finished. No single moment
    # does: Azure can start the new instance while the call that changes the configuration is still running, so a
    # time taken after the call can miss it, and an unrelated instance can start then too, so a time taken before
    # the call can mistake that one for it. So:
    #
    # * When the version changes, the version alone decides, and start times don't matter.
    # * When it doesn't, acceptedAt is taken before the change, so the new instance isn't missed. Taking an
    #   unrelated instance for it is harmless, as both run the same release. Both times are in whole seconds,
    #   which is enough, as the requests a resolver makes before the change take longer than that.
    acceptedAt: Timestamp = Field(
        default_factory=lambda: datetime.now(UTC),
        description=(
            "When Azure IPAM accepted the request, in UTC, before it made any change. When `previousVersion` is "
            "null, a remediation that restarts the service has done so once `/api/status` reports a later `startTime`."
        )
    )
    previousVersion: str | None = Field(
        default=None,
        description=(
            "The version that was running, when the remediation replaces it with another. The service has then "
            "restarted once `/api/status` reports a different `version`. Null when the version doesn't change."
        )
    )
