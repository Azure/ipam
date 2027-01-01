from datetime import UTC, datetime
from typing import Annotated, Any, Literal
from uuid import UUID

from netaddr import AddrFormatError, IPAddress, IPNetwork
from pydantic import (
    AliasChoices,
    AwareDatetime,
    BaseModel,
    ConfigDict,
    EmailStr,
    Field,
    GetCoreSchemaHandler,
    GetJsonSchemaHandler,
    OnErrorOmit,
    PlainSerializer,
    ValidationError,
    WithJsonSchema,
    computed_field,
    model_validator,
)
from pydantic.json_schema import JsonSchemaValue
from pydantic_core import CoreSchema, core_schema

POOL_DESCRIPTION = (
    "Every address in the subnet can be assigned to an endpoint, including the first and last "
    "(the network and broadcast addresses). When false, only host addresses can be assigned."
)

#####################
#   COMMON MODELS   #
#####################

# Generic building blocks that don't describe an Azure IPAM resource or belong to one area of the API.

# Names that shipped in snake_case before v4.0.0, and timestamps that shipped as Unix times, keep working
# alongside their replacements until v5.0.0, so existing automation has a release to move over. Each use is
# marked "remove in v5.0.0".

def deprecated_name(name: str, return_type: Any) -> Any:
    """Return a response field repeating the field ``name`` under its deprecated snake_case name."""

    # Marked deprecated in the schema only, as Pydantic's own deprecated flag warns on every serialization.
    return computed_field(
        property(lambda self: getattr(self, name)),
        return_type=return_type,
        description=f"Deprecated: use `{name}` instead. This name will be removed in v5.0.0.",
        json_schema_extra={"deprecated": True}
    )

def deprecated_unix_time(name: str, return_type: Any) -> Any:
    """Return a response field repeating the timestamp ``name`` as the Unix time it replaces."""

    def unix_time(self):
        value = getattr(self, name)

        return value.timestamp() if value is not None else None

    return computed_field(
        property(unix_time),
        return_type=return_type,
        description=f"Deprecated: use `{name}` instead. A Unix time, which will be removed in v5.0.0.",
        json_schema_extra={"deprecated": True}
    )

def accepts_deprecated_name(name: str, deprecated: str, **kwargs: Any) -> Any:
    """Return a request field that also accepts its deprecated snake_case name."""

    description = f"Also accepted as `{deprecated}`, which is deprecated and will be removed in v5.0.0."

    if kwargs.get('description'):
        description = f"{kwargs.pop('description')} {description}"

    return Field(validation_alias=AliasChoices(name, deprecated), description=description, **kwargs)

class AcceptsDeprecatedNames(BaseModel):
    """Request body whose fields also accept a deprecated name, which must agree with the current one if both are sent."""

    # A client moving between names can send both to work with any version, but if they disagree
    # there's no way to tell which one the client meant.
    @model_validator(mode='before')
    @classmethod
    def reject_conflicting_names(cls, data: Any) -> Any:
        if isinstance(data, dict):
            for field in cls.model_fields.values():
                if isinstance(field.validation_alias, AliasChoices):
                    sent = [x for x in field.validation_alias.choices if x in data]

                    if any(data[x] != data[sent[0]] for x in sent[1:]):
                        raise AssertionError(f"'{sent[0]}' and '{sent[1]}' have different values, send only '{sent[0]}'")

        return data

def rfc3339(value: datetime) -> str:
    """Format ``value`` as an RFC 3339 timestamp in UTC, in whole seconds, such as ``2026-12-10T06:37:31Z``."""

    return value.astimezone(UTC).replace(microsecond=0).isoformat().replace("+00:00", "Z")

def timestamp_now() -> str:
    """The current time as an RFC 3339 timestamp, as Azure IPAM stores and returns times."""

    return rfc3339(datetime.now(UTC))

# Every timestamp the API returns, in the form ``rfc3339`` describes, as Azure IPAM also stores them. A
# ``datetime`` or a Unix time is accepted too, for times the engine produces itself.
Timestamp = Annotated[
    AwareDatetime,
    PlainSerializer(rfc3339, return_type=str),
    WithJsonSchema({"type": "string", "format": "date-time"})
]

class IPv4Network(str):
    """
    Pydantic-compatible ``str`` subtype that validates a value as an IPv4
    network in CIDR notation (e.g. ``10.0.0.0/8``).
    """

    @classmethod
    def __get_pydantic_core_schema__(
        cls, source_type: Any, handler: GetCoreSchemaHandler
    ) -> CoreSchema:
        return core_schema.no_info_after_validator_function(cls.validate, handler(str))

    @classmethod
    def __get_pydantic_json_schema__(
        cls, core_schema: CoreSchema, handler: GetJsonSchemaHandler
    ) -> JsonSchemaValue:
        json_schema = handler(core_schema)
        json_schema = handler.resolve_ref_schema(json_schema)
        json_schema['pattern'] = 'x.x.x.x/x'
        json_schema['examples'] = [
            '10.0.0.0/8',
            '172.16.0.0/16',
            '192.168.0.0/24'
        ]

        return json_schema

    @classmethod
    def validate(cls, input_value: str):
        try:
            IPNetwork(input_value, version=4)
        except (AddrFormatError, TypeError, ValueError):
            raise ValueError('invalid IPv4 network format')
        return input_value

class IPv4Address(str):
    """
    Pydantic-compatible ``str`` subtype that validates a value as an IPv4
    address (e.g. ``10.0.0.1``).
    """

    @classmethod
    def __get_pydantic_core_schema__(
        cls, source_type: Any, handler: GetCoreSchemaHandler
    ) -> CoreSchema:
        return core_schema.no_info_after_validator_function(cls.validate, handler(str))

    @classmethod
    def __get_pydantic_json_schema__(
        cls, core_schema: CoreSchema, handler: GetJsonSchemaHandler
    ) -> JsonSchemaValue:
        json_schema = handler(core_schema)
        json_schema = handler.resolve_ref_schema(json_schema)
        json_schema['pattern'] = 'x.x.x.x'
        json_schema['examples'] = [
            '10.0.0.1',
            '172.16.0.1',
            '192.168.0.1'
        ]

        return json_schema

    @classmethod
    def validate(cls, input_value: str):
        # Checked by parsing alone, as netaddr reads 0.0.0.0 as false
        try:
            IPAddress(input_value, version=4)
        except (AddrFormatError, TypeError, ValueError):
            raise ValueError('invalid IPv4 address format')
        return input_value

# The prefix length of an IPv4 CIDR to find, such as 24 for a /24. Whether one of that size fits is for the
# allocation to decide, so any valid length is accepted here.
PrefixLength = Annotated[int, Field(ge=0, le=32, description="Network mask bits, from 0 to 32, such as 24 for a /24.")]

class CIDROrSizeReq(BaseModel):
    """Request body that asks for either a specific CIDR or the next available one of a size, in fields named ``cidr`` and ``size``."""

    # A null value is treated as not sent, so exactly one of the two must have a value
    @model_validator(mode='before')
    @classmethod
    def require_cidr_or_size(cls, data: Any) -> Any:
            if isinstance(data, dict):
                if data.get('cidr') is not None and data.get('size') is not None:
                    raise AssertionError("the 'cidr' and 'size' parameters can only be used alternatively")
                if data.get('cidr') is None and data.get('size') is None:
                    raise AssertionError("it is required to provide either the 'cidr' or 'size' parameter")

            return data

class JSONPatch(BaseModel):
    """A single JSON Patch (RFC 6902) operation used to update a resource."""

    op: str
    path: str
    value: Any = None

#######################
#   RESPONSE MODELS   #
#######################

class CIDRContainer(BaseModel):
    """The Space and Block containing a given network or CIDR range."""

    space: str
    block: str

class VNet(BaseModel):
    """Reference to an Azure Virtual Network associated with a Block, tracked by resource ID and active status."""

    id: str
    active: bool | None = None

class Network(BaseModel):
    """Reference to a generic Azure network resource associated with a Block, tracked by resource ID and active status."""

    id: str
    active: bool | None = None

class ExtEndpoint(BaseModel):
    """An endpoint (named host) with a description and IP address defined within an external subnet."""

    name: str
    desc: str
    ip: str

class ExtSubnet(BaseModel):
    """A subnet within an external network, containing a CIDR range and its endpoints."""

    name: str
    desc: str
    cidr: str
    pool: bool = Field(default=False, description=POOL_DESCRIPTION)
    endpoints: list[ExtEndpoint]

class ExtSubnetExpand(BaseModel):
    """An external subnet enriched with its parent space, block, and external network context."""

    name: str
    desc: str
    space: str
    block: str
    external: str
    cidr: str
    pool: bool = Field(default=False, description=POOL_DESCRIPTION)
    endpoints: list[ExtEndpoint]

class ExtSubnetUtil(BaseModel):
    """An external subnet with address utilization (total addresses and endpoints defined within it)."""

    name: str
    desc: str
    cidr: str
    pool: bool = Field(default=False, description=POOL_DESCRIPTION)
    endpoints: list[ExtEndpoint]
    size: int
    used: int

class ExtNet(BaseModel):
    """An external (non-Azure) network defined within a Block, with a CIDR range and child subnets."""

    name: str
    desc: str
    cidr: IPv4Network
    subnets: list[ExtSubnet]

class ExtNetExpand(BaseModel):
    """An external network enriched with its parent space and block context."""

    name: str
    desc: str
    space: str
    block: str
    cidr: IPv4Network
    subnets: list[ExtSubnet]

class ExtNetUtil(BaseModel):
    """An external network with address utilization (total addresses and address space assigned to subnets)."""

    name: str
    desc: str
    cidr: IPv4Network
    subnets: list[ExtSubnetUtil]
    size: int
    used: int

class VNets(BaseModel):
    """A collection of Virtual Network resource IDs."""

    ids: list[str]

class Subnet(BaseModel):
    """A subnet within a Virtual Network, identified by name and address prefix."""

    name: str
    prefix: str

class SubnetUtil(BaseModel):
    """A subnet with address utilization details (total and used address counts)."""

    name: str
    prefix: str
    size: int
    used: int

class BlockedBy(BaseModel):
    """An External Network or Reservation occupying one of a network's prefixes."""

    type: Literal['external', 'reservation']
    # A Reservation is named by its ID, which is null for Reservations created by other users.
    name: str | None
    cidr: str
    prefix: str

class NetworkExpand(BaseModel):
    """A network resource with expanded details including its prefixes and Azure resource context."""

    name: str
    id: str
    prefixes: list[str]
    resourceGroup: str
    subscriptionId: str
    tenantId: str

    # Deprecated names, remove in v5.0.0
    resource_group = deprecated_name("resourceGroup", str)
    subscription_id = deprecated_name("subscriptionId", str)
    tenant_id = deprecated_name("tenantId", str)

class NetworkExpandBlocked(BaseModel):
    """A network resource with expanded details and the External Network(s) and/or Reservation(s) overlapping its prefixes."""

    # Only returned for includeBlocked, which is new in v4.0.0, so there are no deprecated names to carry.
    name: str
    id: str
    prefixes: list[str]
    resourceGroup: str
    subscriptionId: str
    tenantId: str
    # Required rather than defaulted, so an unblocked response cannot match this model.
    blockedBy: list[BlockedBy]

class VNetExpand(BaseModel):
    """A Virtual Network with expanded details including its prefixes, subnets, and Azure resource context."""

    name: str
    id: str
    prefixes: list[str]
    subnets: list[Subnet]
    resourceGroup: str
    subscriptionId: str
    tenantId: str

    # Deprecated names, remove in v5.0.0
    resource_group = deprecated_name("resourceGroup", str)
    subscription_id = deprecated_name("subscriptionId", str)
    tenant_id = deprecated_name("tenantId", str)

class VNetExpandUtil(BaseModel):
    """A Virtual Network with expanded details and address utilization (total and used address counts)."""

    name: str
    id: str
    prefixes: list[str]
    subnets: list[SubnetUtil]
    resourceGroup: str
    subscriptionId: str
    tenantId: str
    size: int
    used: int

    # Deprecated names, remove in v5.0.0
    resource_group = deprecated_name("resourceGroup", str)
    subscription_id = deprecated_name("subscriptionId", str)
    tenant_id = deprecated_name("tenantId", str)

class Reservation(BaseModel):
    """A CIDR reservation within a Block, tracking creation/settlement metadata and status."""

    # Null for Reservations created by other users, unless the caller can see every user's Reservations.
    id: str | None
    cidr: str
    desc: str | None = None
    createdAt: Timestamp
    createdBy: str
    settledAt: Timestamp | None = None
    settledBy: str | None = None
    status: str

    # Deprecated names, remove in v5.0.0
    createdOn = deprecated_unix_time("createdAt", float)
    settledOn = deprecated_unix_time("settledAt", float | None)

class ReservationExpand(BaseModel):
    """A CIDR reservation enriched with its parent space, block, and a derived IPAM reservation ID tag."""

    # Null for Reservations created by other users, unless the caller can see every user's Reservations.
    id: str | None
    space: str | None = None
    block: str | None = None
    cidr: str
    desc: str | None = None
    createdAt: Timestamp
    createdBy: str
    settledAt: Timestamp | None = None
    settledBy: str | None = None
    status: str
    tag: dict | None = None

    # Deprecated names, remove in v5.0.0
    createdOn = deprecated_unix_time("createdAt", float)
    settledOn = deprecated_unix_time("settledAt", float | None)

    @model_validator(mode='before')
    @classmethod
    def format_tag(cls, data: Any) -> Any:
        if isinstance(data, dict) and data.get('id'):
            data["tag"] = { "X-IPAM-RES-ID": data["id"]}

        return data

class Block(BaseModel):
    """A network Block within a Space, containing a CIDR, its Virtual Networks, externals, and reservations."""

    name: str
    cidr: str
    vnets: list[VNet]
    externals: list[ExtNet]
    resv: list[Reservation]

class BlockExpand(BaseModel):
    """A Block with its Virtual Networks expanded to full detail."""

    name: str
    cidr: str
    vnets: list[VNetExpand]
    externals: list[ExtNet]
    resv: list[Reservation]

class BlockUtil(BaseModel):
    """A Block with address utilization (total and used address counts)."""

    name: str
    cidr: str
    vnets: list[VNet]
    externals: list[ExtNetUtil]
    resv: list[Reservation]
    size: int
    used: int

class BlockExpandUtil(BaseModel):
    """A Block with expanded Virtual Networks and address utilization."""

    name: str
    cidr: str
    vnets: list[VNetExpandUtil]
    externals: list[ExtNetUtil]
    resv: list[Reservation]
    size: int
    used: int

class Space(BaseModel):
    """A top-level Space that groups related network Blocks."""

    name: str
    desc: str
    blocks: list[Block]

class SpaceExpand(BaseModel):
    """A Space with its Blocks and Virtual Networks expanded to full detail."""

    name: str
    desc: str
    blocks: list[BlockExpand]

class SpaceUtil(BaseModel):
    """A Space with per-Block and aggregate address utilization."""

    name: str
    desc: str
    blocks: list[BlockUtil]
    size: int
    used: int

class SpaceExpandUtil(BaseModel):
    """A Space with expanded Blocks and aggregate address utilization."""

    name: str
    desc: str
    blocks: list[BlockExpandUtil]
    size: int
    used: int

######################
#   REQUEST MODELS   #
######################

class SpaceReq(BaseModel):
    """Request body for creating or updating a Space."""

    name: str
    desc: str

class BlockReq(BaseModel):
    """Request body for creating a Block with a name and CIDR."""

    name: str
    cidr: IPv4Network

class SpaceCIDRReq(AcceptsDeprecatedNames):
    """Request body for finding the next available CIDR of a given size across a Space's Blocks."""

    blocks: list[str]
    size: PrefixLength
    desc: str | None = None
    # Deprecated names, remove in v5.0.0
    reverseSearch: bool | None = accepts_deprecated_name("reverseSearch", "reverse_search", default=False)
    smallestCidr: bool | None = accepts_deprecated_name("smallestCidr", "smallest_cidr", default=False)

class BlockCIDRReq(CIDROrSizeReq, AcceptsDeprecatedNames):
    """Request body for reserving a CIDR within a Block, either by explicit CIDR or by size."""

    size: PrefixLength | None = None
    cidr: IPv4Network | None = None
    desc: str | None = None
    # Deprecated names, remove in v5.0.0
    reverseSearch: bool | None = accepts_deprecated_name("reverseSearch", "reverse_search", default=False)
    smallestCidr: bool | None = accepts_deprecated_name("smallestCidr", "smallest_cidr", default=False)

    @model_validator(mode='before')
    @classmethod
    def validate_request(cls, data: Any) -> Any:
        if isinstance(data, dict):
            # Deprecated names, remove 'reverse_search' and 'smallest_cidr' in v5.0.0
            if 'cidr' in data and any(x in data for x in ['reverseSearch', 'smallestCidr', 'reverse_search', 'smallest_cidr']):
                if data['cidr'] is not None:
                    raise AssertionError("the 'cidr' parameter can only be used in conjuction with 'desc'")

        return data

class ExtNetReq(CIDROrSizeReq):
    """Request body for creating an external network, either by explicit CIDR or by size."""

    name: str
    desc: str
    cidr: IPv4Network | None = None
    size: PrefixLength | None = None

class ExtSubnetReq(CIDROrSizeReq):
    """Request body for creating an external subnet, either by explicit CIDR or by size."""

    name: str
    desc: str
    cidr: IPv4Network | None = None
    size: PrefixLength | None = None
    pool: bool = Field(default=False, description=POOL_DESCRIPTION)

class ExtEndpointReq(BaseModel):
    """Request body for creating an endpoint within an external subnet."""

    name: str
    desc: str
    ip: IPv4Address | None

SpaceUpdate = Annotated[list[JSONPatch], None]

BlockUpdate = Annotated[list[JSONPatch], None]

ExtNetUpdate = Annotated[list[JSONPatch], None]

ExtSubnetUpdate = Annotated[list[JSONPatch], None]

ExtEndpointUpdate = Annotated[list[JSONPatch], None]

VNetsUpdate = Annotated[list[str], None]

VNetsPatch = Annotated[list[JSONPatch], None]

ExtNetsUpdate = Annotated[list[ExtNet], None]

DeleteExtEndpointsReq = Annotated[list[str], None]

DeleteResvReq = Annotated[list[str], None]

####################
#   AZURE MODELS   #
####################

class VNetPeering(BaseModel):
    """A peering connection from a Virtual Network to a remote network."""

    name: str
    remoteNetwork: str
    state: str

class VWanHub(BaseModel):
    """An Azure Virtual WAN hub with its address prefix, containing Spaces/Blocks, and peerings."""

    name: str
    id: str
    prefix: IPv4Network
    vwanName: str
    vwanId: str
    parentContainers: list[CIDRContainer] = []
    resourceGroup: str
    subscriptionId: UUID
    tenantId: str
    peerings: list[VNetPeering]
    size: int

class AzureNetwork(BaseModel):
    """An Azure network resource (VNet or vWAN hub) with its prefixes, peerings, and utilization."""

    name: str
    id: str
    type: str
    prefixes: list[IPv4Network]
    resourceGroup: str
    subscriptionId: UUID
    tenantId: str
    peerings: list[VNetPeering]
    size: int
    used: int | None = None

####################
#   ADMIN MODELS   #
####################

class Admin(BaseModel):
    """An IPAM administrator, either a user (with email) or a service principal."""

    type: Literal["User", "Principal"]
    name: str
    email: EmailStr | None = None
    id: UUID

    @model_validator(mode='before')
    @classmethod
    def validate_request(cls, data: Any) -> Any:
        if isinstance(data, dict):
            if 'type' in data and 'email' in data:
                if data['type'] == "Principal" and data['email'] is not None:
                    raise ValueError("email should not be set for 'principal' type")
            if 'type' in data and 'email' not in data:
                if data['type'] == "User":
                    raise ValueError("email must be set for 'user' type")

        return data

AdminsUpdate = Annotated[list[JSONPatch], None]

Subscription = Annotated[UUID, None]

Exclusions = Annotated[list[UUID], None]

ExclusionsUpdate = Annotated[list[JSONPatch], None]

###################
#   USER MODELS   #
###################

class ViewColumnOrder(BaseModel):
    """Every column of a table, in the order shown."""

    orderedColIds: list[str]

class ViewColumnSize(BaseModel):
    """A column's width in pixels, and its flex where the column fills the remaining space."""

    colId: str
    width: int | float | None = None
    flex: int | float | None = None

class ViewColumnSizing(BaseModel):
    """The size of each column of a table."""

    columnSizingModel: list[ViewColumnSize]

class ViewColumnVisibility(BaseModel):
    """The columns of a table that are hidden."""

    hiddenColIds: list[str]

class ViewColumnPinning(BaseModel):
    """The columns of a table pinned to its left and right edges."""

    leftColIds: list[str]
    rightColIds: list[str]

class ViewSortItem(BaseModel):
    """A sorted column and its direction."""

    colId: str
    sort: Literal["asc", "desc"]
    type: Literal["default", "absolute"] | None = None

class ViewSort(BaseModel):
    """The sorted columns of a table, in the order the sorts apply."""

    sortModel: list[ViewSortItem]

class ViewSettings(BaseModel):
    """
    The saved layout of a table: the column sections of AG Grid's grid state. A section is
    omitted where it holds nothing, such as `sort` when no column is sorted.
    """

    # Other sections of the grid state, such as filters, aren't part of a layout and are dropped.
    model_config = ConfigDict(extra="ignore")

    version: str | None = Field(default=None, description="Version of AG Grid that saved the layout.")
    columnOrder: ViewColumnOrder | None = None
    columnSizing: ViewColumnSizing | None = None
    columnVisibility: ViewColumnVisibility | None = None
    columnPinning: ViewColumnPinning | None = None
    sort: ViewSort | None = None

    @classmethod
    def is_layout(cls, view) -> bool:
        """Whether a stored view is a layout a table can apply: valid, and holding at least one section."""

        try:
            parsed = cls.model_validate(view)
        except ValidationError:
            return False

        return any(getattr(parsed, name) is not None for name in cls.model_fields if name != "version")

class User(BaseModel):
    """IPAM user settings such as dark mode and API refresh interval, along with the user's access."""

    id: UUID
    darkMode: bool
    apiRefresh: int
    isAdmin: bool
    roles: list[UUID] = Field(description="IDs of the roles the user holds, as listed by `GET /roles`.")

class UserExpand(BaseModel):
    """IPAM user settings expanded to include saved grid view configurations."""

    id: UUID
    darkMode: bool
    apiRefresh: int
    isAdmin: bool
    roles: list[UUID] = Field(description="IDs of the roles the user holds, as listed by `GET /roles`.")
    # A view saved in another format, such as before v4, is left out rather than failing the whole read.
    views: dict[str, OnErrorOmit[ViewSettings]]

UserUpdate = Annotated[list[JSONPatch], None]

###################
#   ROLE MODELS   #
###################

class RoleDefinition(BaseModel):
    """A role that can be held in Azure IPAM, and the permissions it grants."""

    id: UUID = Field(description="Stable identifier, referenced by a user's `roles`. Never changes once published.")
    name: str
    description: str
    builtIn: bool = Field(description="Defined by Azure IPAM rather than created in this deployment.")
    permissions: list[str] = Field(
        description=(
            "Names of the permissions the role grants, as listed in the Permissions Reference. New permissions "
            "may be added in future releases."
        ),
        examples=[["associations/read", "externals/read"]]
    )

###################
#   TOOL MODELS   #
###################

class VNetCIDRReq(AcceptsDeprecatedNames):
    """Request body for finding the next available CIDR for a new Virtual Network."""

    space: str
    blocks: list[str]
    size: PrefixLength
    # Deprecated names, remove in v5.0.0
    reverseSearch: bool | None = accepts_deprecated_name("reverseSearch", "reverse_search", default=False)
    smallestCidr: bool | None = accepts_deprecated_name("smallestCidr", "smallest_cidr", default=False)

class SubnetCIDRReq(AcceptsDeprecatedNames):
    """Request body for finding the next available CIDR for a new subnet within a Virtual Network."""

    # Deprecated names, remove in v5.0.0
    vnetId: str = accepts_deprecated_name("vnetId", "vnet_id")
    size: PrefixLength
    reverseSearch: bool | None = accepts_deprecated_name("reverseSearch", "reverse_search", default=False)
    smallestCidr: bool | None = accepts_deprecated_name("smallestCidr", "smallest_cidr", default=False)

class NewSubnetCIDR(BaseModel):
    """Response describing an available CIDR for a new subnet within a Virtual Network."""

    vnetName: str
    resourceGroup: str
    subscriptionId: str
    cidr: str

    # Deprecated names, remove in v5.0.0
    vnet_name = deprecated_name("vnetName", str)
    resource_group = deprecated_name("resourceGroup", str)
    subscription_id = deprecated_name("subscriptionId", str)

class NewVNetCIDR(BaseModel):
    """Response describing an available CIDR for a new Virtual Network within a Space/Block."""

    space: str
    block: str
    cidr: str

class CIDRCheckReq(BaseModel):
    """Request body for checking whether a CIDR overlaps existing IPAM-managed networks."""

    cidr: IPv4Network

class CIDRCheckRes(BaseModel):
    """Result describing an existing network that overlaps the requested CIDR.

    For non-admin callers, the identity fields are null when the network isn't associated with a Block.
    """

    name: str | None
    id: str | None
    resourceGroup: str | None
    subscriptionId: UUID | None
    tenantId: UUID | None
    prefixes: list[IPv4Network]
    containers: list[CIDRContainer]

    # Deprecated names, remove in v5.0.0
    resource_group = deprecated_name("resourceGroup", str | None)
    subscription_id = deprecated_name("subscriptionId", UUID | None)
    tenant_id = deprecated_name("tenantId", UUID | None)

#####################
#   HEALTH MODELS   #
#####################

class HealthCheck(BaseModel):
    """Result of a single dependency health check."""

    ok: bool
    detail: str | None = None

class Health(BaseModel):
    """Overall health status with per-dependency check results."""

    ok: bool
    checks: dict[str, HealthCheck]

#####################
#   STATUS MODELS   #
#####################

class ImageDetails(BaseModel):
    """Details of the container image the engine is running from."""

    imageId: str
    imageVersion: str
    imageCodename: str
    imagePrettyName: str

    # Deprecated names, remove in v5.0.0
    image_id = deprecated_name("imageId", str)
    image_version = deprecated_name("imageVersion", str)
    image_codename = deprecated_name("imageCodename", str)
    image_pretty_name = deprecated_name("imagePrettyName", str)

class Status(BaseModel):
    """Runtime status of the engine including version, stack, environment, start time and current time."""

    status: str
    version: str
    stack: str
    environment: str
    startTime: Timestamp
    serverTime: Timestamp
    mode: str | None = Field(
        default=None,
        description=(
            "`production` when serving normally; `upgrading` while the database is prepared for this build;"
            " `upgradeFailed` when preparing it stopped on an error; `staging` on a deployment slot that"
            " hasn't been swapped into production; `incompatible` when this build is older than the data;"
            " `databaseUnavailable` when Azure IPAM can't reach or use its database."
            " Every API route except `/api/status` and `/api/health` returns `503` outside `production`."
            " New modes may be added."
        )
    )
    requiredSchema: int | None = Field(
        default=None,
        description=(
            "The lowest database schema version a release must support to read this deployment's data."
            " Null until Azure IPAM has read it from the database."
        )
    )
    container: ImageDetails | None = None

####################
#   ERROR MODELS   #
####################

class Error(BaseModel):
    """Error body returned by the global exception handler in ``main.py``."""

    error: str
