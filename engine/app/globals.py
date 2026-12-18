import json
import os
from datetime import UTC, datetime

import aiohttp
from azure.core.pipeline.transport import AioHttpTransport

from app.models import rfc3339

ROOT_DIR = os.path.dirname(os.path.abspath(__file__))

# Process start time (RFC 3339, UTC), captured once when this module is first
# imported at engine startup. Exposed via /api/status so clients can detect a
# restart: the value changes when a new process comes up.
_START_TIME = datetime.now(UTC)

# App Service passes a Key Vault reference's own text in place of a value it can't resolve.
KEY_VAULT_REFERENCE_PREFIX = "@Microsoft.KeyVault("

AZURE_ENV_MAP = {
    'AZURE_PUBLIC': {
        'AZURE_ARM': 'management.azure.com',
        'AZURE_MGMT': 'management.core.windows.net',
        'AUTH_HOST': 'login.microsoftonline.com'
    },
    'AZURE_US_GOV': {
        'AZURE_ARM': 'management.usgovcloudapi.net',
        'AZURE_MGMT': 'management.core.usgovcloudapi.net',
        'AUTH_HOST': 'login.microsoftonline.us'
    },
    'AZURE_US_GOV_SECRET': {
        'AZURE_ARM': 'management.azure.microsoft.scloud',
        'AZURE_MGMT': 'management.azure.microsoft.scloud',
        'AUTH_HOST': 'login.microsoftonline.microsoft.scloud'
    },
    'AZURE_GERMANY': {
        'AZURE_ARM': 'management.microsoftazure.de',
        'AZURE_MGMT': 'management.core.cloudapi.de',
        'AUTH_HOST': 'login.microsoftonline.de'
    },
    'AZURE_CHINA': {
        'AZURE_ARM': 'management.chinacloudapi.cn',
        'AZURE_MGMT': 'management.core.chinacloudapi.cn',
        'AUTH_HOST': 'login.chinacloudapi.cn'
    }
}

class Globals:
    def __init__(self):
        self._shared_transport = None
        self._schema_version = None

    @property
    def IPAM_VERSION(self):
        with open(os.path.join(ROOT_DIR, "version.json")) as version_file:
            return json.load(version_file)['app']

    @property
    def SCHEMA_VERSION(self):
        # Monotonic integer, decoupled from the app SemVer. Bumped only when the
        # Cosmos document shapes change. Used for the compatibility check and to
        # decide whether a production-slot convergence pass is needed. Read once,
        # so a process whose files are replaced while it runs keeps describing the
        # code it loaded rather than the code that replaced it.
        if self._schema_version is None:
            with open(os.path.join(ROOT_DIR, "version.json")) as version_file:
                self._schema_version = int(json.load(version_file)['schema'])

        return self._schema_version

    @property
    def START_TIME(self):
        return rfc3339(_START_TIME)

    @property
    def MANAGED_IDENTITY_ID(self):
        return os.environ.get('MANAGED_IDENTITY_ID')

    @property
    def CLIENT_ID(self):
        return os.environ.get('CLIENT_ID') or os.environ.get('ENGINE_APP_ID')

    @property
    def CLIENT_SECRET(self):
        return os.environ.get('CLIENT_SECRET') or os.environ.get('ENGINE_APP_SECRET')

    @property
    def TENANT_ID(self):
        return os.environ.get('TENANT_ID')

    @property
    def COSMOS_URL(self):
        return os.environ.get('COSMOS_URL')

    @property
    def COSMOS_KEY(self):
        return os.environ.get('COSMOS_KEY')

    @property
    def KEYVAULT_URL(self):
        return os.environ.get('KEYVAULT_URL')

    # @property
    # def ROOT_MGMT_GROUP(self):
    #     return self.root_mgmt_group

    @property
    def AZURE_ARM_URL(self):
        azure_env = os.environ.get('AZURE_ENV')

        azure_arm_url = AZURE_ENV_MAP[azure_env]['AZURE_ARM'] if azure_env in AZURE_ENV_MAP else AZURE_ENV_MAP['AZURE_PUBLIC']['AZURE_ARM']

        # return 'https://{}/user_impersonation'.format(azure_arm_url)
        return azure_arm_url

    @property
    def AZURE_ENV(self):
        azure_env = os.environ.get('AZURE_ENV')

        return azure_env if azure_env else 'AZURE_PUBLIC'

    @property
    def AUTHORITY_HOST(self):
        azure_env = os.environ.get('AZURE_ENV')

        azure_auth_host = AZURE_ENV_MAP[azure_env]['AUTH_HOST'] if azure_env in AZURE_ENV_MAP else AZURE_ENV_MAP['AZURE_PUBLIC']['AUTH_HOST']

        return azure_auth_host

    @property
    def DATABASE_NAME(self):
        db_name = os.environ.get('DATABASE_NAME')

        return db_name if db_name else 'ipam-db'

    @property
    def CONTAINER_NAME(self):
        ctr_name =  os.environ.get('CONTAINER_NAME')

        return ctr_name if ctr_name else 'ipam-ctr'

    @property
    def SHARED_TRANSPORT(self):
        if self._shared_transport is None:
            conn = aiohttp.TCPConnector(limit=100)
            session = aiohttp.ClientSession(connector=conn)
            self._shared_transport = AioHttpTransport(session=session, session_owner=False)

        return self._shared_transport

    @property
    def SLOT_NAME(self):
        # App Service sets this to 'Production' for the production slot and the
        # slot name (e.g. 'staging') otherwise. Unset for container/k8s/local.
        return os.environ.get('WEBSITE_SLOT_NAME')

    @property
    def IS_PRODUCTION_SLOT(self):
        # Treat 'unset' as production so non-slot deployments (container 'latest',
        # zip, Kubernetes, local) always run with full functionality.
        slot = os.environ.get('WEBSITE_SLOT_NAME')

        return slot is None or slot.lower() == 'production'

    @property
    def DEPLOYMENT_STACK(self):
        ipam_stack = ""

        if os.environ.get('WEBSITE_SITE_NAME'):
            if os.environ.get('FUNCTIONS_WORKER_RUNTIME'):
                ipam_stack = "Function"
            else:
                ipam_stack = "App"

            if os.environ.get('WEBSITE_STACK'):
                if os.environ.get('WEBSITE_STACK') == 'DOCKER':
                    ipam_stack += "Container"
                else:
                    ipam_stack += "Native"
            else:
                ipam_stack = "LegacyCompose"
        elif os.environ.get('CONTAINER_APP_HOSTNAME'):
            ipam_stack = "ContainerApp"
        elif os.environ.get('KUBERNETES_SERVICE_HOST'):
            ipam_stack = "Kubernetes"
        elif os.path.exists('/.dockerenv'):
            ipam_stack = "Docker"
        else:
            ipam_stack = "Unknown"

        return ipam_stack

globals = Globals()
