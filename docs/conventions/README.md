# Conventions and Guardrails

## Overview

This page is for anyone changing Azure IPAM's code. It records the places where the obvious approach is the wrong one, so you don't have to rediscover them. It opens with how Azure IPAM decides what a caller can see, which applies to almost every endpoint.

These aren't style preferences. In each case, the natural approach leads to a bug, a security gap or inaccurate documentation. If you're about to remove something described here because it looks redundant, read the relevant entry first.

Each entry covers three things:

- **The rule:** What to do, and what never to do
- **The reason:** Why the obvious alternative fails
- **The failure mode:** What you see when it goes wrong

For setting up an environment to work in, see the [Development](/development/README.md) documentation. For the process of getting a change accepted, see the [Contributing](/contributing/README.md) documentation.

> **NOTE:** Adding a new pattern to this page? Keep the same shape: the rule, the reason and the failure mode. A convention nobody understands is a convention that gets reverted.

## Deciding What a Caller Can See

Azure IPAM often needs a broader view than the person asking to answer a question correctly. Use that broader view to work out the answer, and let the caller's own permissions decide what the response contains.

For example, when a user checks whether a range overlaps anything, Azure IPAM considers every network within its scope, including networks that user can't see in Azure. Otherwise it might report a range as free when it isn't. The user learns that the range is in use, without learning anything about the network using it.

To support this, Azure IPAM reads Azure in one of two ways. It can use its own read-only access, which covers everything within its scope. Or it can act on the caller's behalf through the [on-behalf-of](https://learn.microsoft.com/entra/identity-platform/v2-oauth2-on-behalf-of-flow) flow, which sees only what the caller can see. Which one a request uses depends on what the answer requires, not only on whether the caller is an administrator.

When you write or change an endpoint:

- **Query with the scope the answer needs.** Every Azure query states its scope with `AzureScope`. Allocation and overlap checks are Azure IPAM's own work, so they use `AzureScope.SYSTEM` and consider every applicable network, including ones the caller can't see. Anything shown to a caller uses the caller's scope from `get_azure_scope`, which is `TENANT` for administrators and `CALLER` otherwise. If a response to a user who isn't an administrator would include details of virtual networks that aren't associated with a Block, or of the subnets and endpoints of associated networks, either query with the caller's scope or remove those details.
- **Withhold details without changing the shape.** Set withheld fields to `null`, and keep every item in a response the same shape. Don't return a different model, or a placeholder such as `"unknown"` that automation would treat as a real value.
- **Don't use on-behalf-of for service principals.** The flow only works for users. Treat a service principal that isn't an administrator as having no Azure visibility of its own.
- **Treat Reservation IDs as sensitive.** A Reservation ID is what links a virtual network to its Reservation, so only return it to the user who created the Reservation and to administrators.
- **Check every endpoint that returns the object.** The Spaces endpoints return Blocks together with their networks, External Networks and Reservations. A restriction on a dedicated endpoint only holds if every other endpoint returning the same data applies it too.
- **Show the address plan as it's stored.** When the UI displays part of the address plan, such as the networks associated with a Block, take it from an endpoint that returns the plan, not one scoped to the caller's view of Azure. A network the caller can't see in Azure is still part of the plan, and a view built from their Azure resources would show it as missing. For the same reason, `GET /spaces/{space}/blocks/{block}/available` resolves the Block's associated networks with `AzureScope.TENANT`, even when the rest of its list uses the caller's scope.
- **Keep the tool endpoints stable.** The `/tools` endpoints are designed for automation as much as for people, so keep their responses consistent from release to release.

Together, these keep allocation and overlap answers accurate for everyone, while the details each user sees match their Azure permissions and stay consistent across every endpoint.

For the principles behind these rules, see the [Roles and Permissions](/roles-permissions/README.md#guiding-principles) documentation.

## Declaring Permissions

Never check whether the caller is an administrator, and never hand-write an "admin only" note or a `403` response. Declare the permission a route or decision needs, and let both enforcement and the documentation come from that declaration.

Permissions live in `engine/app/permissions.py`. Each `Permission` is a `resource/action` pair, such as `externals/update`, where the action matches the HTTP method: `read`, `create`, `update` or `delete`. A permission that guards a parameter rather than a method is named for the parameter instead, as `spaces/expand` guards `expand`. The qualifier `/all` means "not just your own", as in `reservations/read/all`. Each `Role` defines a stable `id`, the `name` and `description` shown to people, and the permissions the role holds. `ROLES` lists every role by `id`, and `GET /roles` publishes the same definitions, so the API and the UI describe roles from one place.

A permission exists for each decision the code makes about access, even when every current role holds it. `associations/read` and `externals/read` are held by both roles today, so no one is refused, but they let a future role be denied access without changing any routes. Don't add a permission for something the code doesn't decide, such as reading Spaces or creating your own Reservations.

When a route requires a permission, declare it on the route:

```python
@router.post(
    "",
    summary = "Create New Space",
    response_model = Space,
    status_code = 201,
    dependencies = [Depends(requires(Permission.SPACES_CREATE))]
)
async def create_space(...):
    ...
```

When only a parameter is restricted, depend on a parameter gate made with `requires_param`. The gate declares the query parameter itself, so your route only has to depend on it:

```python
async def get_spaces(
    expand: bool = Depends(expand_gate),
    ...
):
```

When a route is open to everyone but what it returns depends on the caller, ask the caller's grants:

```python
async def get_block_reservation(..., grants: Grants = Depends(get_grants)):
    if not grants.can(Permission.RESERVATIONS_READ_ALL):
        ...
```

The OpenAPI generator in `engine/app/openapi.py` walks each route's dependency tree and annotates what it finds:

- **A route gate** for a permission the User role doesn't hold appends `(Admin Only)` to the operation summary, notes the requirement at the top of its description and attaches a documented `403`.
- **A parameter gate** appends `(Admin Only)` to the parameter it guards rather than the summary, because the endpoint itself isn't restricted. It still notes at the top of the description that some parameters require an administrator, and attaches the `403`.

You can see the result in the [API](/api/README.md) documentation, where admin-restricted operations are labeled in the endpoint list.

Decisions made with `grants.can(...)` inside an open route aren't annotated, because the route itself isn't restricted. Describe what each caller receives in the route's docstring instead, as `cidrCheck` does.

Enforcement and documentation come from a single declaration, so they can't disagree. The alternative, annotating `responses={403: ...}` by hand on every restricted endpoint, leaves metadata sitting next to the actual check without being derived from it. The first time someone adds a guard and forgets the annotation, the published API contract is wrong and nothing catches it.

To add a permission, add it to `Permission` with a one-line description in `DESCRIPTIONS`, and to the `permissions` of each role that holds it. To add a parameter gate, create it with `requires_param`. The generator reads the markers these gates carry as it walks the dependency tree, so there is no registry for you to keep in sync.

A role's `id` is part of the API: users report the roles they hold by `id`, and automation can rely on it. Change a role's `name` or `description` freely, but never its `id`.

Marking is best effort and never fatal. If route introspection breaks, most likely after a FastAPI upgrade because it relies on `fastapi.routing.iter_route_contexts`, the engine still serves a valid schema and only loses the annotations. Watch for this line the first time the API schema is requested, by opening `/api/docs` or `/api/openapi.json` after the engine starts:

```text
OpenAPI generated successfully (35 admin-marked operations)
```

A count of `0`, or a `WARNING` that the markings could not be applied, means the generator needs attention. Enforcement is unaffected either way, because the gates are ordinary dependencies.

> **NOTE:** Ownership decisions, such as refusing to cancel another user's Reservation, are made with `grants.can(...)` inside routes that everyone may call. They aren't marked as admin restrictions in the API documentation, because the route itself isn't restricted.

## Authenticating API Endpoints

Never declare `authorization` as a `Header(...)` parameter. Use `Depends(get_token_auth_header)` when a route needs the caller's token.

The OpenAPI specification requires that a header parameter named `Authorization` be ignored. Swagger UI honors that literally, rendering the input box and then silently dropping whatever you type into it when the request is built. Every **Try it out** call then returns a `401`, even with a valid token pasted in.

The token is advertised as an `HTTPBearer` security scheme instead, which is what makes the **Authorize** button work. `get_token_auth_header` reads the token from that scheme's credentials, and `validate_token` depends on `get_token_auth_header`, so the scheme is a sub-dependency of the check rather than a separate router dependency:

```python
async def get_token_auth_header(
    credentials: HTTPAuthorizationCredentials | None = Security(ipam_security)
) -> str:
    ...

async def validate_token(token: str = Depends(get_token_auth_header)):
    ...
```

Chaining them this way means an endpoint can't advertise authentication without also enforcing it. Were the scheme a separate router dependency, a router could declare the padlock and omit the check, producing an endpoint that looks protected in the documentation while accepting every request.

Read the token with `Depends(get_token_auth_header)` rather than parsing the `Authorization` header yourself. FastAPI resolves a dependency once per request, so the token a route receives is exactly the one `validate_token` checked. A separate parser can take a different value from the same header, such as one that isn't trimmed, and pass on a token that was never validated. The scheme is declared with `auto_error=False`, so `get_token_auth_header` decides how a missing token is reported.

For guidance on obtaining a token and calling the API, see the [API](/api/README.md) documentation.

## Naming API Fields

Use camelCase for every name the API exposes: JSON fields, query parameters and path segments, and names clients send or read as values, such as map keys and the paths in a JSON Patch, like a saved view's name. The same applies to the columns an Azure Resource Graph query returns and to the fields the UI adds to API data, since both end up beside the API's own fields.

- **Write acronyms as ordinary words.** Use `privateIp` and `vnetId`, not `privateIP` or `vNetId`. This follows the [Azure REST API Guidelines](https://github.com/microsoft/api-guidelines/blob/vNext/azure/Guidelines.md#json-field-name-casing).
- **Spell out abbreviations.** Use `managementGroupId` and `privateEndpointName`, not `mgId` or `peName`. Keep the Azure terms Azure IPAM already uses throughout its API: `vnet`, `vhub`, `vwan`, `vmss`, `ip`, `id` and `cidr`. `desc` and `resv` are also accepted at this time, as long-standing field names on Spaces, Blocks, External Networks and Reservations, but don't use them as a model for new names.
- **Keep Resource Graph's own column names.** Project `resourceGroup`, `subscriptionId` and `tenantId` as they are, rather than renaming them.
- **Keep each language's own style for code.** Python variables and functions follow PEP 8, so only the names that cross the API boundary are camelCase. In the UI, everything is camelCase, apart from values defined elsewhere, such as MSAL error codes.

Clients convert names mechanically, and only words convert cleanly in both directions. A converter turns `vNetName` into `v_net_name`, so a client that maps names by rule, such as the Azure IPAM Terraform provider, reads the wrong field. A published name can't change without breaking that automation, so choose it with this rule before the endpoint is published.

Cosmos DB documents follow the same rules, with one exception. Every document keeps its `tenant_id` field, because `/tenant_id` is the container's partition key path, and changing it means moving every document to a new container. The response models never return it.

> **NOTE:** Some published names, such as `resource_group` on expanded networks, shipped in snake_case before this rule. They're deprecated, and each is marked `remove in v5.0.0` in the code. Until then, response models repeat each old name with `deprecated_name()`, and request models accept it with `accepts_deprecated_name()`. A request model with deprecated names derives from `AcceptsDeprecatedNames`, which rejects a request whose two names have different values. If you ever need to rename a published name, use the same helpers so the old name keeps working until the next major release. The [Deprecated Names](/api/README.md#deprecated-names) section of the API documentation lists them for clients.

## Returning Times

Return every time as an [RFC 3339](https://datatracker.ietf.org/doc/html/rfc3339) timestamp in UTC, to the second, such as `2026-12-10T06:37:31Z`, as the [Azure REST API Guidelines](https://github.com/microsoft/api-guidelines/blob/vNext/azure/Guidelines.md#json-date-time-is-rfc3339) require, and store it the same way. Declare the field as `Timestamp` from `app/models.py`, which accepts a `datetime`, an RFC 3339 string or a Unix time and returns it in this form. Format any other time with `rfc3339()`, or `timestamp_now()` for the current time, including values that don't pass through a response model, such as `serverTime` in `/api/status`, a time in a notification's `data` and the times stored in Cosmos DB. A date with no time of day is an RFC 3339 full date, such as `2027-03-31`.

Name each one for what it records, following Azure Resource Manager's [common types](https://github.com/Azure/azure-rest-api-specs/blob/main/specification/common-types/resource-management/v5/types.json):

- **When something happened to a record:** End the name in `At`, such as `createdAt`, `settledAt` and `checkedAt`. Azure Resource Manager's `systemData` uses `createdAt` and `lastModifiedAt`.
- **When a process started or ended:** Use `startTime` and `endTime`, as Azure Resource Manager's operation status does. `serverTime` in `/api/status`, the server's current time, follows the same form.
- **A date with no time of day:** End the name in `Date`, such as `retirementDate`.

A Unix time reads as a plain number, so a client has to know what it is before it can show it as a date. An RFC 3339 timestamp says what it is, and most languages parse it directly. PowerShell converts it to a `DateTime` without being asked. A time published in the wrong form can't be corrected in place, as a field can't hold a number for old clients and a string for new ones, so the fix needs a new name and a release of overlap.

> **NOTE:** `createdOn` and `settledOn` on Reservations shipped as Unix times before this rule. They're deprecated in favor of `createdAt` and `settledAt`, and computed from them by `deprecated_unix_time()` until they're removed in v5.0.0. The v4 baseline converts the Unix times stored by earlier releases into `createdAt` and `settledAt`.

## HTTP Clients and Sovereign Clouds

Use `aiohttp` for outbound HTTP requests. Both `requests` and `httpx` are banned, and ruff enforces the ban.

`requests` and `httpx` validate TLS against the `certifi` roots bundled with them, so they can't see the sovereign cloud roots that `WEBSITES_INCLUDE_CLOUD_CERTS` adds to the system certificate store, which `aiohttp` uses. Code that uses them passes every commercial cloud test and then fails in secret clouds, where the failure is expensive to diagnose.

The ban lives in `engine/pyproject.toml` under `flake8-tidy-imports.banned-api`, so you'll catch it at lint time rather than at deployment time.

## Querying Cosmos DB

Pass every value a query compares against as a parameter, and never build it into the query text. `cosmos_query()` in `engine/app/routers/common/cosmos.py` takes the Cosmos DB SDK's own parameter list:

```python
await cosmos_query(
    "SELECT * FROM c WHERE c.type = 'space' AND LOWER(c.name) = LOWER(@space)",
    tenant_id,
    [{"name": "@space", "value": space}]
)
```

A parameter reaches Cosmos DB separately from the query and is only ever compared as a value, whatever characters it contains. It also lets Cosmos DB reuse one query plan for every value, rather than compiling a new query each time the text changes. Microsoft's guidance for Cosmos DB recommends parameters for both reasons.

Ruff enforces this with `S608` in `engine/pyproject.toml`, which rejects query text built with `.format()`, an f-string or `+`, so you'll catch it at lint time.

## Changing How Data Is Stored

Change how a document is stored with a convergence step in `engine/app/schema/steps.py`, and raise `schema` in `engine/app/version.json` to the step's version. Never change stored data from startup code or a route.

When you remove or reshape something, do it in two releases, which is known as expand-contract:

1. **Expand:** Release code that reads both the old and the new shape. It can write the new shape, and an additive step (`breaking=False`) can backfill it.
2. **Contract:** In a later release, once no instance runs a release that only reads the old shape, remove the old shape in a breaking step (`breaking=True`).

An additive step must work both ways round. Newer code must accept a document without the new field, reading it with `.get()` and a default, and older code must accept a document with it.

The reason is that a release isn't replaced everywhere at once. A deployment slot swap, several App Service instances or a rolling update in Kubernetes can leave the previous release serving while the new one converges the database. A breaking step raises `minReadable` before it changes anything, and a running instance normally checks it again within about a minute, so an older one stops serving shortly after. Until it does, though, it can still accept and complete requests, so the step can't be sure it saw the last write in the old shape.

The failure mode is a document in a shape the running release can't read. Every request that touches it returns `500`, and nothing converts it, as the step that would have done so has already run. A field that's read with `doc['field']` and was added by an additive step fails the same way for documents an older release wrote.

When no default is right for every document, work the value out as the document is read. For example, `pool` on External Subnets depends on each subnet's endpoints. `cosmos_query()` adds it through `normalize_space()` in `engine/app/routers/common/legacy.py`, which also converts what releases before v4 store differently. Reading never writes the result, so add a convergence step that stores it.

## Saving Lists

When the UI saves a list that someone else can also change, such as a Block's associations, never send the page's copy of it with `PUT`. Send a [JSON Patch](https://datatracker.ietf.org/doc/html/rfc6902) that starts with a `test` of the list the page read, followed by a `replace`. `replaceIfUnchanged()` in `ui/src/utils/listChanges.js` builds both operations. If the list has changed since, the Engine returns `409` and saves nothing.

How the page prepares its save depends on what the list controls:

- **Merge when each item stands on its own.** The Associations and Subscription Exclusions pages read the latest list just before saving, and use `applyChanges()` to apply only what the user added or removed.
- **Ask the user when the whole list matters.** The Admins page tests against the list it loaded, so any change made since then is refused. It then shows the latest list with the user's changes in place, for them to check and save again. Merging could remove the last administrator without anyone seeing it, and an empty list makes every user an administrator.

In the Engine, build the route with `list_patch_rules()` and `patch_list()` from `engine/app/routers/common/patch.py`, and decorate it with `cosmos_retry`. Pass `patch_list()` the list as `GET` returns it rather than as it's stored, because the `test` compares it with what the page read.

The ETag check in `cosmos_replace()` doesn't cover this. It protects the time between the Engine's own read and write, not the time a page has been open, and a retry writes the same outdated list again.

The failure mode is a change that disappears without an error. An administrator whose access was removed gets it back, or a fulfilled Reservation loses its network and its range looks free.

## Querying Azure Resource Graph

End every query in `engine/app/routers/argquery.py` with an `order by` on columns that together identify a row. That's the resource ID for a query that returns one row per resource, and the resource ID followed by the subnet and IP addresses for a query that returns one row per IP configuration. Lowercase IDs with `tolower()`, as Azure doesn't keep their capitalization consistent, and wrap `dynamic` values such as `privateIp` in `tostring()` so they sort as text.

When a route combines several queries, keep the combined result in a fixed order too. Collect the results with `asyncio.gather()`, which returns them in the order given, rather than appending each as it finishes. Sort anything read from the Azure SDK instead of Resource Graph, such as Scale Sets outside Azure Public, by the same columns in Python.

Resource Graph returns at most 1,000 rows per request, and `arg_query_helper()` in `engine/app/routers/common/resource_graph.py` fetches the rest page by page. Without an `order by`, Resource Graph doesn't keep the same order from one page to the next, so some rows come back twice and others never come back. The number of rows still matches the total Resource Graph reports, so nothing flags it. Microsoft's guidance on [working with large data sets](https://learn.microsoft.com/azure/governance/resource-graph/concepts/work-with-data) describes unordered results as random and not repeatable.

The failure only appears where a query returns more than 1,000 rows, so it passes every test in a smaller tenant. Where it does appear, a missing virtual network looks deleted, and its address space looks free when a Reservation is allocated. To check a query in a small tenant, run it with `az graph query` and `--first 10`, follow each `--skip-token` to the end, and confirm every row comes back exactly once.

## Validating Names and Descriptions

Check every name and description the API accepts with a rule from `engine/app/routers/common/validation.py`, such as `SPACE_NAME.validate(space.name)` in a handler, or `check=SPACE_DESC` and `error=SPACE_DESC.error` in a PATCH rule. Never write the pattern, the `re` call or the error message into a route.

Each rule pairs a resource type's pattern with its error message, and `validate` raises `400` with that message. Every type has its own pattern constant, such as `SPACE_DESC_REGEX`, even though they all share the same two rules today, so one type can change without affecting the others. Change its message at the same time. The interface checks the same patterns as the user types, from `ui/src/utils/validation.js`, so a change to one file needs the same change to the other.

Each rule compiles its pattern once and matches the whole value with `re.fullmatch`, without `re.IGNORECASE`, for two reasons:

- **`re.match` accepts a trailing newline.** In Python, `$` also matches just before a newline at the end of the string, so with `re.match` a name such as `Prod` followed by a newline passes and is stored with the newline.
- **`re.IGNORECASE` widens the pattern.** With it, `[a-zA-Z]` also matches a few non-ASCII letters, such as the Kelvin sign, which the interface rejects. The patterns already list both cases.

Make an optional field optional in both places. If the request model declares `desc: str | None = None`, call `validate(req.desc, required=False)`, so a missing value is allowed and any value that's present is checked. If every value must have one, as for Spaces, External Networks, Subnets and Endpoints, declare the field as `str` so that leaving it out returns `422`. A field the model marks optional but the handler always checks fails with `500` when it's left out, and a field the handler doesn't check stores whatever is sent, of any length, in a document shared by every user of the Space.

## Finding Resources by Name

Find a Space, Block, External Network, External Subnet or Endpoint named in a request with the helpers in `engine/app/routers/common/names.py`. In a route that deletes something, use `named_item()` or `named_index()` for every name in the path. Everywhere else, use `target_item()` or `target_index()`. For a list of names, use `target_items()`. Never compare names in a route, and never take the first match.

Names are matched ignoring case. Stored names can differ only in case, and several Blocks can have exactly the same name, so a request can match more than one item:

- **`target_item()`:** Uses the one spelled exactly as requested, and returns `400` asking for a rename when no single one is. A `PATCH` that only renames may rename the first of several spelled the same, as nothing else tells them apart.
- **`named_item()`:** Returns `400` whenever more than one item matches. Choosing by spelling isn't safe for a delete. Once the first item is gone, a repeated request matches only the other one, and deletes that too.

Validate a change against the item you found. Pass a `PATCH` validator the parent and index from the document the route writes, and leave the item out of a comparison by its index, never by its name. Write back the Space document you found, as `cosmos_replace()` uses it for both the document and its ETag.

When a route compares names itself, a request that spells a name differently from the stored one can treat the item as its own neighbor. A CIDR change then skips the check that the new range still holds the item's contents. Taking the first match changes or deletes the wrong one of two items whose names differ only in case. Leaving an item out by its lowercased name also leaves out the other one, so either can be renamed to the other's name.

## Notification Detectors

Raise an exception when a notification detector can't complete its check. Never catch the error and return an empty list.

The notification framework keeps each detector's last successful result and reuses it until the detector's maximum age passes. When a detector raises, the framework keeps that last result and tries again after a delay that doubles with each consecutive failure, starting at the detector's minimum interval and never exceeding its maximum age. It logs the first failure and the recovery, but not the retries in between, so a dependency that stays unreachable, such as GitHub from a network without internet access, costs one attempt per maximum age and one log entry rather than an error on every retry. An empty list means something else entirely: the check ran and found nothing to report. A detector that returns one when it fails is telling the framework that every notification it raised has gone away.

If the registry and update detectors caught their own errors, for example, a brief Azure Resource Manager or GitHub failure would hide their notifications until the next successful check, including the critical one for deployments still pulling from the legacy registry.

When an upstream service asks you to wait, as GitHub does after a rate limit, raise `RetryAfter` from `engine/app/notifications/errors.py` with the number of seconds it asked for. Do the same when the service reports a state that will change on its own shortly, as the `update` detector does for a release whose ZIP file hasn't been uploaded yet. The detector won't run again until that time has passed, or until the framework's own retry delay has, whichever is longer, even when someone selects **Refresh**. Don't add your own retries or backoff for an unreachable service. Raise, and let the framework schedule the next attempt.

A condition that retrying won't change is an answer, not a failure. When Key Vault reports that the client secret is missing or disabled, or denies access to it, the `secret_expiry` detector logs a warning once and returns an empty list, because a deployment that doesn't keep its secret in Key Vault has no expiration date to warn about. Any other error from Key Vault still raises.

When a detector already knows the problem exists and only an extra detail fails, such as whether it can offer a fix, report the notification without that detail. The `registry` detector reads which registry the deployment uses from its own configuration, so it raises the notification even when it can't reach the official registry, and only leaves out the switch. Raising there would hide the notification completely on an instance that has never completed the check, such as one behind a firewall that blocks the official registry. Stop the extra lookup before the framework's time limit, counting from when the detector started, so a slow response doesn't cancel the whole detector.

Register each detector in `engine/app/notifications/detectors/__init__.py` with a maximum age and a minimum interval that suit what it calls. A detector that only reads local state can use `0` for both and run on every request. One that calls an external service should keep well clear of that service's limits, remembering that every engine instance runs its detectors independently. The maximum age also sets the longest a failing detector waits between retries, so choose one you're content to wait for once the service is back.

Open every credential and client a detector creates with `async with`, as `secret_expiry` and `web_client` in `engine/app/notifications/appservice.py` do. The framework cancels a detector that runs past its time limit, and only `async with` closes them then. An Azure credential that's never closed leaves its HTTP session open, which is logged as an error when it's discarded.

When a change made through Azure IPAM itself alters what a detector reports, call `recheck` from `engine/app/notifications` with the detector's name once the change is saved, as the admin endpoints do for the `setup` detector. The notification then reflects the change on the next request rather than after the detector's maximum age, which only has to bound how long another engine instance can lag behind.

Set `confirm` on a `resolve` action whose fix can't be undone, such as one that deletes data, or that moves the deployment to an older version, to the text that tells the user what it does. Set `confirmLabel` to the label of the button that confirms it, such as `Delete permanently`. The interface asks the user to confirm with that text and label before making the request, as the `address_space` detector's cleanup shows.

Write every notification `message` as a triple-quoted string, however short, wrapped wherever reads best (an f-string if it includes values). Write every `title` as an ordinary single-line string, and keep shared sentences that are inserted into messages, such as `REASON`, as ordinary strings too. Don't split text into adjacent string literals. That style makes every author decide where to break the text, and a missing space at the end of one piece silently runs two words together. The `Notification` model normalizes the text for you: the title is collapsed onto one line, and each paragraph of the message is joined into one, so line breaks and indentation in the source never reach the reader. Separate paragraphs with a blank line. The interface displays them as separate paragraphs.

## Engine Credentials

Create every Azure credential for the Engine app registration with `get_client_credentials()` or `get_obo_credentials()` in `engine/app/routers/common/credentials.py`. Never construct a `ClientSecretCredential` or `OnBehalfOfCredential` yourself.

Those two functions return credentials that classify each sign-in and record its outcome in `engine/app/engine_access.py`. That record is how Azure IPAM tells everyone its client secret has expired, or that Conditional Access is blocking it, without making a single call of its own to find out. It's also how an error response knows whose fault a failure is. A sign-in that bypasses them is invisible to both, and a request made on a user's behalf goes back to telling them *your credentials may be expired or invalid* when the problem is Azure IPAM's own secret, sending them off to fix something that isn't broken.

Resource Graph queries follow the same rule. Run them through `arg_query()` or `arg_query_helper()` in `engine/app/routers/common/resource_graph.py`. `arg_query()` takes a `scope`, and any scope other than `AzureScope.CALLER` runs the query as Azure IPAM itself. `arg_query_helper()` takes the credentials directly, so pass `app_only=True` whenever they're Azure IPAM's own. A successful query as the engine is what proves its Reader role is intact, and a denied one is what reports it missing. Without `app_only`, a missing role is mistaken for a user who can't see the resource.

Ruff enforces the first half of this through `banned-api` in `engine/pyproject.toml`, which rejects importing either credential class anywhere except `engine/app/engine_access.py`. Managed identity credentials, used for Cosmos DB, Key Vault and the App Service configuration, belong to a separate identity and aren't affected.

## Container Base Images

Pin each Python base image to a Python version and an operating system release, and nothing finer. `python:3.12-slim-trixie` is the pattern to follow: Python 3.12 on Debian 13, with whatever patch release and security fixes are current when the image is built.

Each of the alternatives fails in its own way. A tag such as `python:3.11-slim` follows whichever Debian release is current, so a new Debian release changes the images at their next build without anything in this repository changing. Pin a patch release or an image digest instead, and security fixes stop arriving at all until someone remembers the pin is there. Pinning to the Python version and operating system release sits between the two: routine updates arrive on their own, and the big changes only happen when someone decides they should.

The Function App image is the one exception. Microsoft doesn't publish an operating system variant of `azure-functions/python:4-python3.12-appservice`, so it runs on whichever release Microsoft chooses, Debian 12 at the moment. It's worth checking which one whenever you revisit the images.

The Node image only builds the interface. Its output is copied into the Python image, so it's pinned to a Node version alone. The legacy `ipam-ui` and `ipam-lb` images, still published for Docker Compose deployments, run on `node:22-slim` and `nginx:alpine` and aren't covered by this rule.

Each tag lives in more than one place, and they all need to change together:

- `Dockerfile.deb`, `Dockerfile.rhel` and `Dockerfile.func`, both at the repository root and under `engine/`
- The `containerMap` in `deploy/deploy.ps1`, `update/update.ps1` and `migrate/migrate.ps1`
- `engine/Dockerfile.dev` and the engine dev container

The scripts are the easy ones to miss. When they build into a private registry they pass their own image as a build argument, which overrides the default in the Dockerfile, so a script that gets left behind keeps building on the old image. Nothing fails. The only sign is a private deployment running a different Python version or operating system from the published images.

The tags also carry the Python version, so they need to move whenever the `python` value in `engine/app/version.json` does. That file sets the Python version for the rest of Azure IPAM, but an image tag has no way to read it.

There's no need to check the images on a schedule. Revisit them when the Python version is about a year from the end of its App Service support (`az webapp list-runtimes --os-type linux` lists the dates), when the Debian or RHEL release is nearing the end of its own support, or when Microsoft moves the Function App image to a new release.

Before you change a tag, confirm the new one exists for every image, because they don't all follow the same naming. Microsoft publishes the Python 3.11 Function App image with a `-bookworm` suffix, for example, but there's no such tag for 3.12. `docker buildx imagetools inspect <image>` checks a tag without pulling it.

## UI Folders, Imports and Naming

Put code that only one feature uses in that feature's folder, and code that more than one feature uses in a top-level folder under `ui/src`. Import across folders with `@/`, and name files after what they contain.

Each top-level folder holds one kind of code:

- **`api/`:** The client for the Engine API
- **`app/`:** The Redux store, with the shared state in `app/slices`
- **`components/`:** UI shared by more than one feature, such as `DraggablePaper` and the AG Grid components in `components/grids`
- **`config/`:** The settings the interface reads when it starts, and the endpoints for each Azure cloud
- **`features/`:** One folder for each area of the interface, such as `features/discover` or `features/configure/basics`
- **`img/`:** The logo, and the icons, each a component
- **`msal/`:** Sign-in and access tokens
- **`utils/`:** Helpers shared by more than one feature, such as the CIDR helpers in `ip.js` and the name and description patterns in `validation.js`

Inside a feature, put its dialogs in `dialogs` and its helpers in `utils`, and give any other group of files a folder named for what it holds, such as `features/discover/renderers` for the Discover grids' cell renderers. When a second feature needs something from inside a feature, move it to a top-level folder rather than importing it from the first feature. Code that every feature imports from inside one of them looks as if it belongs to that feature, so it's the first thing broken when that feature is reorganized.

### Imports

Use `@/` for an import that leaves its own feature or top-level folder, such as `import { DataGrid } from "@/components/grids"`, and a relative path for one that stays inside it. `App.jsx` and `index.jsx`, which sit at the root of `ui/src`, use relative paths. Leave the file extension off.

`@/` is `ui/src`, set in `vite.config.js` and in `jsconfig.json`, which lets VS Code follow it. A relative path that climbs out of its folder, such as `../../../../../components/DraggablePaper`, breaks whenever either file moves, and it's hard to tell where it leads. A relative path inside a feature keeps working when the whole feature moves.

Never import from `index.jsx`. It's the entry point, so it imports `App` and through it almost every module, and any module that imports it joins an import cycle with most of the interface. Code that two modules both need, such as the MSAL instance in `msal/msalInstance.js`, belongs in a module of its own.

### Naming

- **Components:** A PascalCase `.jsx` file named after the component it exports, such as `AddBlock.jsx` for `AddBlock`. This includes components that render nothing, such as `Refresh` and `AuthHandler`.
- **Everything else:** A camelCase `.js` file, including hooks, slices, contexts, constants and helpers, such as `useSavedView.js`, `ipamSlice.js` and `tableContext.js`. ESLint doesn't parse JSX in a `.js` file, so JSX there fails lint. It does apply the React and Rules of Hooks checks to `.js` files, so custom hooks are checked like components.
- **Folders:** camelCase, such as `dialogs` or `externals`. A folder holding a single component and its supporting files can share the component's PascalCase name, as `components/grids/DataGrid` does with `DataGrid.jsx`, `dataGridContext.js` and `index.js`.

Export only the component from a component file. Smaller components that only it uses, such as a grid's cell renderers, can stay in the file without being exported. Put a helper or constant that another file needs in a `.js` file, in the feature's `utils` folder or in the top-level `utils/` folder. Fast Refresh updates a component in place under `npm start` only when its file exports nothing but components. Any other export makes Vite reload the modules that import the file instead, which can reset the page and lose what you've entered.

Declare a module's constants at the top, after the imports and before any function or component, so they're easy to find and change. A value built from a function in the same file, such as a thunk built with `createAsyncThunk` or a theme built by a helper, goes after that function.

Give every component a name that's unique across the interface and says what it is. A grid or page listing things is the plural noun, such as `Spaces` or `Exclusions`. A dialog is a verb and a noun, such as `AddSpace`, `DeleteBlock` or `ManageEndpoints`, with *Add*, *Edit* and *Delete* for a single item and *Manage* for several. Leave out context the folder already gives, so the dialogs in `features/configure/externals` are `AddNetwork` and `AddSubnet`, not `AddExtNetwork`. Don't reuse the name of a library component the file imports, which is why the drawer is `NavDrawer` alongside MUI's `Drawer`. Two components with the same name can't be told apart in React DevTools or in a search.

Match the case of a file exactly in every import. Windows and macOS ignore case in file names and Linux doesn't, so an import of `./dialogs/addBlock` for `AddBlock.jsx` works under `npm start` on Windows and then fails the build in the Linux containers and in the **Lint & Build Checks** CI job.

Rename a file with `git mv` when only the case changes, rather than in File Explorer or your editor. Git on Windows ignores case by default, so it doesn't notice a rename made outside it. `git status` shows no change, and Git keeps the old name, which is the name a Linux checkout gets:

```powershell
git mv ./dialogs/addBlock.jsx ./dialogs/AddBlock.jsx
```

## AG Grid Tables

Set up every grid through `ui/src/components/grids/agGridSetup.js`, and use only what AG Grid Community provides. Import the module from any component that renders `AgGridReact`, as `DataGrid.jsx`, `ConfigureGrid.jsx` and `ManageEndpoints.jsx` do. Never register AG Grid modules anywhere else.

`agGridSetup.js` registers `AllCommunityModule` once for every grid, before the first one is created. A grid that renders before any module is registered still shows its rows, but the features that need a module don't work, such as row selection and column filters. The only sign is error #200 in the browser console. Registering in one shared module means no grid depends on another having rendered first.

Don't set properties or use features that belong to an AG Grid Enterprise module. The Community package ignores Enterprise properties, such as `suppressColumnsToolPanel` and `cellSelection`, without a warning, so they look like configuration that does something when it doesn't. The [Column Options Reference](https://www.ag-grid.com/react-data-grid/column-properties/) and the [Grid Options Reference](https://www.ag-grid.com/react-data-grid/grid-options/) name the module each property needs, and nothing from `ag-grid-enterprise` is available. AG Grid's Columns Tool Panel is one of those features, which is why `DataGrid.jsx` builds its own **Manage Columns** menu with `getAllGridColumns()` and `getDisplayNameForColumn()`.

Keep every grid's columns filling its width, so a column locked to the right, such as **Actions**, stays at the right edge. Don't let a drag leave the columns past it either. `ui/src/components/grids/gridColumns.js` holds the rules, and `DataGrid.jsx`, `ConfigureGrid.jsx` and `ManageEndpoints.jsx` all use them:

- **Columns that can grow:** Data columns with no `maxWidth`. Pass `keepGridFilled` to a grid's `onDisplayedColumnsChanged`, `onColumnResized` and `onDragStarted` to keep them filling the width. Resizing a column takes its `flex` away, and AG Grid only stretches flex columns to the right of it. So when the last shown column that can grow is resized, `keepGridFilled` gives it back the `flex` from its definition.
- **Resizing:** When the user lets go of a column's edge, `keepGridFilled` sizes that column so the drag hasn't made the columns wider than the grid. A column can't end up wider than the space left once the columns to its right reach their minimum width. The last shown column that can grow has nothing to its right to trade width with, so it returns to its width when the drag ends. It takes up whatever width the columns to its left leave, so the user resizes those instead. The correction waits for the drag to end because AG Grid raises its events after the browser draws each step, so correcting during the drag makes the columns shake. Nothing else changes the widths the user set. When they don't fit, such as in a narrower window, the grid scrolls sideways. A drag can then narrow columns but not widen them.
- **Flex values:** Give each column a whole-number `flex` of at least 1, such as `flex: 10` and `flex: 20` for a 1:2 split, or leave it out for `DEFAULT_FLEX`. `flex` works like CSS `flex-grow`, so columns whose `flex` totals less than 1 share out only that part of the free width. With fractional values, hiding columns or dragging one leaves a gap.
- **Fixed widths:** Only a column that holds an icon or a control, such as **Status**, **Pool** or **Actions**, has a fixed width. Give it equal `minWidth` and `maxWidth` and set `resizable: false`, so it doesn't show a resize handle that does nothing. Data columns, numbers included, use `flex` so the user can resize them. To start a narrow data column at a given width, give it a smaller `flex` than its neighbors, such as `flex: 4` beside `flex: 10`.
- **Columns that are always shown:** The **Actions** column, the selection checkbox column (`SELECTION_COLUMN_ID`) and any column with `lockVisible: true`. Set `lockPosition` on a `lockVisible` column too, such as a narrow icon column. AG Grid's `lockVisible` only stops AG Grid's own controls from hiding a column, and **Manage Columns** hides columns through the API, so `DataGrid.jsx` checks it itself.

**Manage Columns** leaves out the columns that are always shown. It disables the entry for the only shown column that can grow, so the user can't leave the grid unable to fill its width. `useSavedView.js` applies the same rules to a saved view, as a view saved before a rule applied, or through the API, can break them. The API can't check a view, as it doesn't know any grid's columns. A saved view can't hide a column that's always shown. If its hidden columns include every column that can grow, the grid's default hidden columns replace them. Columns a view doesn't size, such as ones added since it was saved, get the size from their definitions. Loading a view resets the columns first, so a view looks the same whether the grid opens on it or loads it later.

Style grids with the Theming API, through the `theme` grid option. Never add an `ag-theme-*` class or a `data-ag-theme-mode` attribute to a grid's container. The class belongs to AG Grid's legacy CSS themes, and the Theming API doesn't style anything through it. CSS written against it only works while some container still has the class, so target AG Grid's own class names instead, such as `.ag-row-hover`.

The attribute only works on `<html>`, `<body>` or an element with the `ag-theme-mode` class. On a grid's container it has no effect, and the grid follows the attribute on `<body>`, or stays in light mode if there isn't one. `App.jsx` sets it on `<body>` from the dark mode setting, which switches every grid between the light and dark modes of its theme, as described in [Theme Modes](https://www.ag-grid.com/react-data-grid/theming-colors/#theme-modes). The row hover rules in `ui/src/index.css` read the same attribute.

Give every grid one of the themes in `ui/src/components/grids/gridTheme.js`: `gridTheme`, or `gridThemeNoBorder` for a grid inside a container that draws its own border. Don't build a theme inside a component. A theme built there is a new object on every render unless it's memoized, and each copy is one more place for the grids to drift apart.

Draw any border beside a grid, such as a title bar or a frame around it, in the `border.grid` color from the MUI theme: `borderColor: 'border.grid'` in `sx`, or `theme.palette.border.grid` in `styled()`. `App.jsx` and `gridTheme.js` both take that color from `GRID_BORDER_COLORS`, so these borders always match the grid's own. A hard-coded color only suits one mode. `rgb(224, 224, 224)`, for example, matches the grid in light mode, but in dark mode it's far brighter than the grid's border, so the title bar looks thicker than the grid below it. For borders that aren't next to a grid, use MUI's `divider` color.

Use an AG Grid tooltip, through a column's `tooltip` option, for details about a whole cell or row. Use an MUI `Tooltip` for details about an element inside a cell, such as an icon or an icon button. A grid tooltip anchors to the cell, opens wherever the pointer lands in it and doesn't follow keyboard focus, so it can't point at one element or label a control. AG Grid has no row tooltip, so to describe a row, give every column the same `tooltip` callback, as `Associations.jsx` does.

An MUI `Tooltip` names the element directly inside it for screen readers, so put the button itself inside the `Tooltip`, with any layout wrapper outside it. MUI hides icons from screen readers, so give an icon that shows a value its text with `visuallyHidden` as well, as `InfoCellRenderer.jsx` does.

`ui/src/index.css` sets `pointer-events: none` on `.ag-cell-tooltip`. A cell tooltip opens above its row and stays open while the pointer is over it. Without the rule, it covers the row above and the floating filters, keeps showing one row's details while the pointer is on another, and swallows clicks meant for a filter. Because of the rule, a cell tooltip can't hold links or buttons. The rule depends on AG Grid's class names and tooltip behavior, so check it still works after upgrading AG Grid.

`agGridSetup.js` also turns on AG Grid's [Development Validation](https://www.ag-grid.com/react-data-grid/dev-validation/) while you run the interface with `npm start`. AG Grid then reports a misconfigured grid in full, in the browser console and in an overlay on the grid itself. Vite leaves the validations out of production builds, so they never reach a deployment.
