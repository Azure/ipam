###############################################################################################################
##
## Azure IPAM ZIP Deploy Updater Script
##
###############################################################################################################

# Set minimum version requirements
#Requires -Version 7.2
#Requires -Modules @{ ModuleName="Az.Accounts"; ModuleVersion="2.16.0" }
#Requires -Modules @{ ModuleName="Az.Websites"; ModuleVersion="3.2.0" }
#Requires -Modules @{ ModuleName="Az.Resources"; ModuleVersion="6.16.0" }

# Intake and set global parameters. The code to deploy comes either from a GitHub release (Release) or
# from a ZIP file (ZipFile), so the parameters for each can't be combined.
[CmdletBinding(DefaultParameterSetName = 'Release')]
param(
  [Parameter(Mandatory = $true)]
  [string]
  $AppName,

  [Parameter(Mandatory = $true)]
  [string]
  $ResourceGroupName,

  [Parameter(Mandatory = $false, ParameterSetName = 'Release')]
  [string]
  $GitHubUserName = "Azure",

  [Parameter(Mandatory = $false, ParameterSetName = 'Release')]
  [string]
  $GitHubRepoName = "ipam",

  [Parameter(Mandatory = $false, ParameterSetName = 'Release')]
  [ValidateScript({
    $IndexOfInvalidChar = $_.IndexOfAny([System.IO.Path]::GetInvalidFileNameChars())
    if (-not ($IndexOfInvalidChar -eq -1)) {
      throw [System.ArgumentException]::New("The 'ZipFileName' argument contains one or more invalid characters.")
    }
    if(-not ($_ -match "(\.zip)")) {
      throw [System.ArgumentException]::New("The 'ZipFileName' argument must be of type zip.")
    }
    return $true
  })]
  [string]
  $ZipFileName = "ipam.zip",

  [Parameter(Mandatory = $false, ParameterSetName = 'Release')]
  [ValidateScript({
    if(-not ($_ | Get-Item) ) {
      throw [System.ArgumentException]::New("The specified 'AssetFolder' path does not exist. Please provide a pre-existing folder.")
    }
    return $true
  })]
  [System.IO.DirectoryInfo]
  $AssetFolder,

  [Parameter(Mandatory = $true, ParameterSetName = 'ZipFile')]
  [ValidateScript({
    if(-not ($_ | Test-Path) ) {
      throw [System.ArgumentException]::New("The specified 'ZipFilePath' path does not exist.")
    }
    if(-not ($_ | Test-Path -PathType Leaf) ) {
      throw [System.ArgumentException]::New("The 'ZipFilePath' argument must be a path to a file, not a folder.")
    }
    if($_ -notmatch "(\.zip)") {
      throw [System.ArgumentException]::New("The file specified in the 'ZipFilePath' argument must be of type zip.")
    }
    return $true
  })]
  [System.IO.FileInfo]
  $ZipFilePath,

  [Parameter(Mandatory = $false)]
  [ValidateSet('Debian', 'RHEL')]
  [string]
  $ContainerType,

  [Parameter(Mandatory = $false)]
  [switch]
  $SkipInfraUpdate,

  # Testing aid: forces the ZIP mount shape on clouds that would otherwise build on the server
  [Parameter(Mandatory = $false, DontShow = $true)]
  [switch]
  $RunFromPackage,

  [Parameter(Mandatory = $false)]
  [switch]
  $Force
)

# Root Directory
$ROOT_DIR = (Get-Item $($MyInvocation.MyCommand.Path)).Directory.Parent.FullName

# How a target version relates to the version currently running
enum IpamVersionState {
  Unknown
  Equal
  Newer
  Older
}

# Minimum Required Azure CLI Version
$MIN_AZ_CLI_VER = [System.Version]'2.35.0'

# Azure IPAM-managed registries. Element [0] is the current registry; any other entry
# (legacy production or the dev/test registry) is auto-repointed to [0].
$IPAM_PUBLIC_ACR = @("registry.azureipam.com", "azureipam.azurecr.io", "azureipamdev.azurecr.io")

# App settings whose presence depends on the deployment shape (App vs Function, container vs
# native, standard vs internet-restricted cloud). These are the ONLY settings convergence may
# REMOVE, and only when they do not belong to the detected shape. Everything else - instance
# specific values (storage, content share, App Insights) and anything a user added themselves -
# is never removed and never overwritten.
#
# DOCKER_REGISTRY_SERVER_URL is deliberately absent: it is only required for registries using
# stored credentials. Azure IPAM pulls anonymously (public) or with a managed identity
# (private ACR), so App Service manages and removes the setting on its own.
$IPAM_SHAPE_APP_SETTINGS = @(
  'FUNCTIONS_EXTENSION_VERSION'
  'FUNCTIONS_WORKER_RUNTIME'
  'SCM_DO_BUILD_DURING_DEPLOYMENT'
  'WEBSITE_ENABLE_SYNC_UPDATE_SITE'
  'WEBSITE_RUN_FROM_PACKAGE'
  'WEBSITES_ENABLE_APP_SERVICE_STORAGE'
  'WEBSITES_INCLUDE_CLOUD_CERTS'
)

# Staging slot name used for slot-based updates
$IPAM_SLOT_NAME = "staging"

# Set preference variables
$ErrorActionPreference = "Stop"
$DebugPreference = 'SilentlyContinue'

# Check for Debug Flag (native -Debug common parameter)
$DEBUG_MODE = [bool]$PSCmdlet.MyInvocation.BoundParameters["Debug"].IsPresent
$debugSetting = $DEBUG_MODE ? 'Continue' : 'SilentlyContinue'

# Hide Azure PowerShell SDK Warnings
$Env:SuppressAzurePowerShellBreakingChangeWarnings = $true

# Hide Azure PowerShell SDK & Azure CLI Survey Prompts
$Env:AzSurveyMessage = $false
$Env:AZURE_CORE_SURVEY_MESSAGE = $false

# Set Log File Location
$logPath = Join-Path -Path $ROOT_DIR -ChildPath "logs"
New-Item -ItemType Directory -Path $logPath -Force | Out-Null

# Initialize logging (run transcript + structured detail log + on-demand debug log)
$timestamp = Get-Date -Format "yyyyMMdd-HHmmss"
$transcriptLog = Join-Path -Path $logPath -ChildPath "update_$timestamp.log"
$logFile = Join-Path -Path $logPath -ChildPath "detail_$timestamp.log"
$debugLog = Join-Path -Path $logPath -ChildPath "debug_$timestamp.log"

# Structured file logger (shared, identical pattern with migrate.ps1)
function Write-LogFile {
  param(
    [string]$Message,
    [string]$Level = "INFO",
    [switch]$ToConsole,
    [System.Management.Automation.ErrorRecord]$ErrorRecord = $null
  )

  $logEntry = "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] [$Level] $Message"

  # Always write to log file
  Add-Content -Path $logFile -Value $logEntry -ErrorAction SilentlyContinue

  # Write detailed error information for ERROR level entries
  if ($Level -eq "ERROR" -and $ErrorRecord) {
    $errorDetails = @"
[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] [ERROR-DETAILS] Exception Type: $($ErrorRecord.Exception.GetType().FullName)
[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] [ERROR-DETAILS] Exception Message: $($ErrorRecord.Exception.Message)
[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] [ERROR-DETAILS] Stack Trace: $($ErrorRecord.ScriptStackTrace)
[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] [ERROR-DETAILS] Position: $($ErrorRecord.InvocationInfo.PositionMessage)
[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] [ERROR-DETAILS] Command: $($ErrorRecord.InvocationInfo.MyCommand)
[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] [ERROR-DETAILS] Line: $($ErrorRecord.InvocationInfo.ScriptLineNumber)
[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] [ERROR-DETAILS] ----------------------------------------
"@
    Add-Content -Path $logFile -Value $errorDetails -ErrorAction SilentlyContinue
  }

  # Optionally write to console
  if ($ToConsole) {
    switch ($Level) {
      "ERROR" { Write-Host $Message -ForegroundColor Red }
      "WARNING" { Write-Host $Message -ForegroundColor Yellow }
      "SUCCESS" { Write-Host $Message -ForegroundColor Green }
      default { Write-Host $Message }
    }
  }
}

$containerBuildError = $false

function Get-AccessToken {
  [Diagnostics.CodeAnalysis.SuppressMessageAttribute('PSAvoidUsingConvertToSecureStringWithPlainText', '', Justification = 'Normalizes an ephemeral Azure access token across Az module versions (older Az returns a String, newer returns a SecureString). This is not a stored credential.')]
  param(
    [Parameter(Mandatory = $false)]
    [string]$Resource,
    [Parameter(Mandatory = $false)]
    [switch]$AsPlainText
  )

  $params = @{}
  if ($Resource) { $params['ResourceUrl'] = $Resource }

  $token = (Get-AzAccessToken @params).Token

  if ($AsPlainText) {
    if ($token -is [System.Security.SecureString]) {
      return ConvertFrom-SecureString $token -AsPlainText
    }
    return $token
  } else {
    if ($token -isnot [System.Security.SecureString]) {
      return ConvertTo-SecureString $token -AsPlainText -Force
    }
    return $token
  }
}

function Write-Section {
  param(
    [Parameter(Mandatory = $true)]
    [string]$Title
  )

  Write-Host
  Write-Host "=====================================================" -ForegroundColor Blue
  Write-Host $Title -ForegroundColor Yellow
  Write-Host "=====================================================" -ForegroundColor Blue
}

function Get-BuildLog {
  # The log of an ACR build. Invoke-AzRestMethod uses the cloud and account Azure PowerShell is signed in to.
  param(
    [Parameter(Mandatory = $true)]
    [string]$SubscriptionId,
    [Parameter(Mandatory = $true)]
    [string]$ResourceGroupName,
    [Parameter(Mandatory = $true)]
    [string]$RegistryName,
    [Parameter(Mandatory = $true)]
    [string]$BuildId
  )

  $response = Invoke-AzRestMethod `
    -Method POST `
    -Path "/subscriptions/$SubscriptionId/resourceGroups/$ResourceGroupName/providers/Microsoft.ContainerRegistry/registries/$RegistryName/runs/$BuildId/listLogSasUrl?api-version=2019-04-01"

  if ($response.StatusCode -ne 200) {
    throw "Unable to get the link to the build log (HTTP $($response.StatusCode)): $($response.Content)"
  }

  # The link carries its own access, so the log is read without signing in
  $logLink = ($response.Content | ConvertFrom-Json).logLink

  return Invoke-RestMethod -Method GET -Uri $logLink
}

function Get-AcrBuildId {
  # The ID of the build 'az acr build' queued, from its output, or $null when it failed before queuing one
  param(
    [Parameter(Mandatory = $false)]
    [AllowNull()]
    $BuildOutput
  )

  $match = [regex]::Match("$BuildOutput", 'Queued a build with ID: (\w+)')

  return $match.Success ? $match.Groups[1].Value : $null
}

function Restart-IpamApp {
  param(
    [Parameter(Mandatory=$true)]
    [string]$AppName,
    [Parameter(Mandatory=$true)]
    [string]$ResourceGroupName
  )

  # Restart-AzWebApp restarts App Services and Function Apps alike. Restart-AzFunctionApp first downloads
  # the Functions runtime stacks, and fails whenever Azure adds one it doesn't recognize.
  $restartAttempts = 5
  $restartDelaySeconds = 5

  for ($attempt = 1; $attempt -le $restartAttempts; $attempt++) {
    Write-Host "🔄 Restarting application..." -ForegroundColor Cyan -NoNewline

    try {
      Restart-AzWebApp -Name $AppName -ResourceGroupName $ResourceGroupName -ErrorAction Stop | Out-Null

      Write-Host " ✅ Success" -ForegroundColor Green
      return
    }
    catch {
      if ($attempt -lt $restartAttempts) {
        Write-Host " ⚠️ Restart failed, retrying..." -ForegroundColor Yellow
        Write-LogFile -Message "Restart attempt $attempt of $restartAttempts failed: $($_.Exception.Message)" -Level "WARNING" -ErrorRecord $_

        # An immediate retry meets the same conflict or throttling, so give it a moment to clear
        Start-Sleep -Seconds $restartDelaySeconds
      }
      else {
        Write-Host " ❌ Unable to restart application!" -ForegroundColor Red
        throw
      }
    }
  }
}

function Get-LatestRelease {
  # The latest release and its ZIP Deploy asset, or an error saying what to do when GitHub can't be
  # reached or the asset hasn't been uploaded yet
  param(
    [Parameter(Mandatory=$true)]
    [string]$GitHubUserName,
    [Parameter(Mandatory=$true)]
    [string]$GitHubRepoName,
    [Parameter(Mandatory=$true)]
    [string]$ZipFileName
  )

  Write-Host "🔍 Target GitHub repo: " -ForegroundColor Cyan -NoNewline
  Write-Host "$GitHubUserName/$GitHubRepoName" -ForegroundColor White
  Write-Host "🔍 Fetching the latest release..." -ForegroundColor Cyan -NoNewline

  try {
    $release = Invoke-RestMethod -Method GET -Uri "https://api.github.com/repos/$GitHubUserName/$GitHubRepoName/releases/latest" -ErrorAction Stop
  } catch {
    Write-Host " ❌ Failed" -ForegroundColor Red
    Write-LogFile -Message "Unable to fetch the latest release: $($_.Exception.Message)" -Level "ERROR"

    # GitHub limits requests without a token by IP address, which a busy shared network can use up
    if ([int]$_.Exception.Response.StatusCode -in 403, 429) {
      throw "GitHub is limiting requests from your network. Run the update again later, or download the release yourself and pass it with -ZipFilePath. Nothing was changed."
    }

    throw "Unable to reach GitHub to find the latest release. Check access to api.github.com, or download the release yourself and pass it with -ZipFilePath. Nothing was changed."
  }

  $asset = $release.assets | Where-Object { $_.name -eq $ZipFileName } | Select-Object -First 1

  # Assets are built and uploaded by a separate workflow once a release is published
  if (-not $asset) {
    Write-Host " ❌ Not ready" -ForegroundColor Red
    throw "Azure IPAM $($release.tag_name) doesn't include $ZipFileName yet. Release assets are uploaded a few minutes after a release is published, so run the update again shortly, or pass -ZipFilePath. Nothing was changed."
  }

  Write-Host " ✅ $($release.tag_name)" -ForegroundColor Green

  return [pscustomobject]@{
    Tag   = $release.tag_name
    Asset = $asset
  }
}

function Get-ReleaseVersionInfo {
  <#
    Reads a release's engine/app/version.json from GitHub at its tag, about 100 bytes, which the release's
    ZIP file is built from. Returns $null when it can't be read, so the caller can download the ZIP file
    instead.
  #>
  param(
    [Parameter(Mandatory=$true)]
    [string]$GitHubUserName,
    [Parameter(Mandatory=$true)]
    [string]$GitHubRepoName,
    [Parameter(Mandatory=$true)]
    [string]$Tag
  )

  try {
    $uri = "https://api.github.com/repos/$GitHubUserName/$GitHubRepoName/contents/engine/app/version.json?ref=$([uri]::EscapeDataString($Tag))"

    return Invoke-RestMethod -Method GET -Uri $uri -Headers @{ Accept = 'application/vnd.github.raw+json' } -ErrorAction Stop
  } catch {
    Write-LogFile -Message "Unable to read version.json for release ${Tag}: $($_.Exception.Message)" -Level "WARNING"
    return $null
  }
}

function Test-ZipFile {
  # Whether a file is the release's ZIP Deploy asset: its SHA-256 digest when GitHub records one, otherwise its size
  param(
    [Parameter(Mandatory=$true)]
    [string]$Path,
    [Parameter(Mandatory=$true)]
    [object]$Asset
  )

  if ((Get-Item -LiteralPath $Path).Length -ne $Asset.size) {
    return $false
  }

  if ($Asset.digest -match '^sha256:([0-9a-fA-F]{64})$') {
    return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash -eq $Matches[1]
  }

  return $true
}

function Get-ZipFile {
  # Download the release's ZIP Deploy asset into AssetFolder and verify it, leaving no partial file behind on failure
  param(
    [Parameter(Mandatory=$true)]
    [object]$Release,
    [Parameter(Mandatory=$true)]
    [System.IO.DirectoryInfo]$AssetFolder
  )

  $ZipFilePath = Join-Path -Path $AssetFolder.FullName -ChildPath $Release.Asset.name

  Write-Host "🔍 Downloading the $($Release.Tag) ZIP archive to " -ForegroundColor Cyan -NoNewline
  Write-Host $ZipFilePath -ForegroundColor White

  try {
    Invoke-WebRequest -Uri $Release.Asset.browser_download_url -OutFile $ZipFilePath
  } catch {
    Remove-Item -LiteralPath $ZipFilePath -Force -ErrorAction SilentlyContinue
    Write-LogFile -Message "Unable to download $($Release.Asset.name): $($_.Exception.Message)" -Level "ERROR"
    throw "Unable to download the $($Release.Tag) ZIP archive. Run the update again, or pass -ZipFilePath. Nothing was changed."
  }

  if (-not (Test-ZipFile -Path $ZipFilePath -Asset $Release.Asset)) {
    Remove-Item -LiteralPath $ZipFilePath -Force -ErrorAction SilentlyContinue
    throw "The downloaded $($Release.Asset.name) doesn't match the size or SHA-256 digest GitHub reports for $($Release.Tag). Run the update again. Nothing was changed."
  }

  return Get-Item -LiteralPath $ZipFilePath
}

function Publish-ZipFile {
  param(
    [Parameter(Mandatory=$true)]
    [string]$AppName,
    [Parameter(Mandatory=$true)]
    [string]$ResourceGroupName,
    [Parameter(Mandatory=$true)]
    [System.IO.FileInfo]$ZipFilePath,
    [Parameter(Mandatory=$false)]
    [switch]$UseAPI
  )

  if ($UseAPI) {
    Write-Host "ℹ️ Using Kudu API for ZIP Deploy" -ForegroundColor Cyan
  }

  $publishRetries = 3
  $publishSuccess = $False

  if ($UseAPI) {
    $accessToken = Get-AccessToken -AsPlainText
    $zipContents = Get-Item -Path $ZipFilePath

    $publishProfile = Get-AzWebAppPublishingProfile -Name $AppName -ResourceGroupName $ResourceGroupName
    $zipUrl = ([System.uri]($publishProfile | Select-Xml -XPath "//publishProfile[@publishMethod='ZipDeploy']" | Select-Object -ExpandProperty Node).publishUrl).Scheme
  }

  do {
    try {
      if (-not $UseAPI) {
        Publish-AzWebApp `
          -Name $AppName `
          -ResourceGroupName $ResourceGroupName `
          -ArchivePath $ZipFilePath `
          -Restart `
          -Force `
          | Out-Null
      } else {
        Invoke-RestMethod `
          -Uri "https://${zipUrl}/api/zipdeploy" `
          -Method Post `
          -ContentType "multipart/form-data" `
          -Headers @{ "Authorization" = "Bearer $accessToken" } `
          -Form @{ file = $zipContents } `
          -StatusCodeVariable statusCode `
          | Out-Null

          if ($statusCode -ne 200) {
            throw [System.Exception]::New("Error while uploading ZIP Deploy via Kudu API! ($statusCode)")
          }
      }

      $publishSuccess = $True
    } catch {
      if($publishRetries -gt 0) {
        Write-Host "  ⚠️ Upload failed, retrying..." -ForegroundColor Yellow
        $publishRetries--
      } else {
        Write-Host "  ❌ Unable to upload ZIP Deploy archive!" -ForegroundColor Red
        throw $_
      }
    }
  } while ($publishSuccess -eq $False -and $publishRetries -ge 0)
}

function Get-IpamStatus {
  <#
    The application's /api/status response, or $null when it doesn't answer. Read once, as it supplies
    both the version the application runs and, for a private ACR build, its container distro. A running
    application whose container failed to start accepts the connection but never answers, so the
    request is bounded to 30 seconds.
  #>
  param(
    [Parameter(Mandatory = $true)]
    $ExistingApp
  )

  try {
    $appUri = $ExistingApp.DefaultHostName
    if ([string]::IsNullOrWhiteSpace($appUri)) { $appUri = $ExistingApp.HostNames[0] }

    return Invoke-RestMethod -Method Get -Uri "https://$appUri/api/status" -TimeoutSec 30 -ErrorAction Stop
  } catch {
    Write-LogFile -Message "Unable to read the application's status: $($_.Exception.Message)" -Level "WARNING"
    return $null
  }
}

function ConvertTo-IpamSchema {
  <#
    The database schema a release supports, from its version.json or its image's label. A release that
    doesn't state one is from before v4.0.0, which is schema 0. Returns $null for a value that isn't a
    whole number of zero or more, as nothing can be concluded from it.
  #>
  param(
    [Parameter(Mandatory = $false)]
    [AllowNull()]
    $Value
  )

  if ([string]::IsNullOrWhiteSpace("$Value")) { return 0 }

  $schema = 0

  return ([int]::TryParse("$Value", [ref]$schema) -and $schema -ge 0) ? $schema : $null
}

function Test-IpamSchemaTooOld {
  <#
    Whether a release is known to be unable to read the database: the schema it supports (Target) is lower
    than the lowest one that can (Required). False when either isn't known, which PowerShell would
    otherwise compare as 0.
  #>
  [OutputType([bool])]
  param(
    [Parameter(Mandatory = $false)]
    [AllowNull()]
    $Required,
    [Parameter(Mandatory = $false)]
    [AllowNull()]
    $Target
  )

  return $null -ne $Required -and $null -ne $Target -and $Target -lt $Required
}

function Get-RegistryImageInfo {
  # Reads the version and database schema labels from a remote image WITHOUT pulling it, using
  # the Docker Registry v2 HTTP API. Public registries are read anonymously, and a private ACR
  # with the signed-in Azure account (-UseAzureCredential).
  # Version is $null for an image without a version label (e.g. pre-OCI images). Returns $null
  # if the image can't be read (e.g. anonymous pull disabled, or any transport error) so
  # callers can fall back safely.
  param(
    [Parameter(Mandatory = $true)]
    [string]$Registry,
    [Parameter(Mandatory = $true)]
    [string]$Repository,
    [Parameter(Mandatory = $false)]
    [string]$Tag = 'latest',
    [Parameter(Mandatory = $false)]
    [switch]$UseAzureCredential
  )

  $acceptTypes = @(
    'application/vnd.oci.image.index.v1+json',
    'application/vnd.oci.image.manifest.v1+json',
    'application/vnd.docker.distribution.manifest.list.v2+json',
    'application/vnd.docker.distribution.manifest.v2+json'
  ) -join ', '

  try {
    $baseUri = "https://$Registry"

    # The application's image can name any host, so the signed-in account's token is only sent to an
    # Azure Container Registry address in the signed-in cloud: <registry>.<suffix>, or the regional
    # <registry>.<region>.geo.<suffix>. Any other host is read anonymously.
    $acrSuffix = $UseAzureCredential ? (Get-AzContext).Environment.ContainerRegistryEndpointSuffix : $null
    $sendCredential = $acrSuffix -and $Registry -match "\A[a-z0-9-]+(\.[a-z0-9-]+\.geo)?\.$([regex]::Escape($acrSuffix))\z"

    # Obtain a pull token. If /v2/ is open we proceed without one; otherwise we
    # parse the Bearer challenge (realm + service) and request a repository:pull token.
    $token = $null
    try {
      Invoke-WebRequest -Uri "$baseUri/v2/" -Method Get -UseBasicParsing -ErrorAction Stop | Out-Null
    } catch {
      $response = $_.Exception.Response

      if ($null -ne $response -and [int]$response.StatusCode -eq 401) {
        $bearer = $response.Headers.WwwAuthenticate | Where-Object { $_.Scheme -eq 'Bearer' } | Select-Object -First 1

        if ($bearer -and $bearer.Parameter -match 'realm="([^"]+)"') {
          $realm = $Matches[1]
          $service = if ($bearer.Parameter -match 'service="([^"]+)"') { $Matches[1] } else { $Registry }
          $scope = "repository:${Repository}:pull"

          if ($sendCredential) {
            # ACR exchanges a Microsoft Entra access token for a refresh token, then that for a pull token
            $exchange = Invoke-RestMethod -Uri "$baseUri/oauth2/exchange" -Method Post -ContentType 'application/x-www-form-urlencoded' -ErrorAction Stop -Body @{
              grant_type   = 'access_token'
              service      = $service
              tenant       = (Get-AzContext).Tenant.Id
              access_token = Get-AccessToken -AsPlainText
            }

            $tokenResp = Invoke-RestMethod -Uri $realm -Method Post -ContentType 'application/x-www-form-urlencoded' -ErrorAction Stop -Body @{
              grant_type    = 'refresh_token'
              service       = $service
              scope         = $scope
              refresh_token = $exchange.refresh_token
            }
          }
          else {
            $tokenUri = "${realm}?service=$([uri]::EscapeDataString($service))&scope=$([uri]::EscapeDataString($scope))"
            $tokenResp = Invoke-RestMethod -Uri $tokenUri -Method Get -ErrorAction Stop
          }

          $token = if ($tokenResp.access_token) { $tokenResp.access_token } else { $tokenResp.token }
        }
      } else {
        throw
      }
    }

    $headers = @{ Accept = $acceptTypes }
    if ($token) { $headers['Authorization'] = "Bearer $token" }

    # Fetch the manifest; if it's a multi-arch index, descend into a linux/amd64 manifest.
    $manifest = Invoke-RestMethod -Uri "$baseUri/v2/$Repository/manifests/$Tag" -Headers $headers -Method Get -ErrorAction Stop
    if ($manifest -is [string]) { $manifest = $manifest | ConvertFrom-Json }

    if ($manifest.manifests) {
      $child = $manifest.manifests |
        Where-Object { $_.platform.os -eq 'linux' -and $_.platform.architecture -eq 'amd64' } |
        Select-Object -First 1
      if (-not $child) {
        $child = $manifest.manifests | Where-Object { $_.platform.architecture -ne 'unknown' } | Select-Object -First 1
      }
      if (-not $child) { $child = $manifest.manifests[0] }

      $manifest = Invoke-RestMethod -Uri "$baseUri/v2/$Repository/manifests/$($child.digest)" -Headers $headers -Method Get -ErrorAction Stop
      if ($manifest -is [string]) { $manifest = $manifest | ConvertFrom-Json }
    }

    $configDigest = $manifest.config.digest
    if (-not $configDigest) { return $null }

    $configHeaders = @{}
    if ($token) { $configHeaders['Authorization'] = "Bearer $token" }

    $config = Invoke-RestMethod -Uri "$baseUri/v2/$Repository/blobs/$configDigest" -Headers $configHeaders -Method Get -ErrorAction Stop
    if ($config -is [string]) { $config = $config | ConvertFrom-Json }

    $version = $config.config.Labels.'org.opencontainers.image.version'

    # 0.0.0 is the Dockerfile default for IPAM_VERSION, so the image was built unstamped
    if ("$version".Trim() -eq '0.0.0') {
      Write-LogFile -Message "Image ${Registry}/${Repository}:${Tag} carries the unstamped 0.0.0 version label; treating the version as unknown." -Level "WARNING"
      $version = $null
    }

    return [PSCustomObject]@{
      Version = [string]::IsNullOrWhiteSpace($version) ? $null : $version
      Schema  = ConvertTo-IpamSchema -Value $config.config.Labels.'com.azureipam.schema'
    }
  } catch {
    Write-LogFile -Message "Unable to read OCI labels from ${Registry}/${Repository}:${Tag} - $($_.Exception.Message)" -Level "WARNING"
    return $null
  }
}

function Resolve-ContainerType {
  <#
    Resolves the container distro ('Debian' or 'RHEL') used to select the Dockerfile for the
    private-ACR image build. An explicit -ContainerType override always wins; otherwise the
    value auto-detected from the app's /api/status (container.imageId) is normalized.
    Returns $null when neither is available so the caller can guide the user rather than fail.
  #>
  param(
    [Parameter(Mandatory = $false)]
    [string]$Override,
    [Parameter(Mandatory = $false)]
    [string]$ProbedImage
  )

  # Explicit override wins (already constrained by the -ContainerType ValidateSet)
  if (-not [string]::IsNullOrWhiteSpace($Override)) {
    return $Override
  }

  switch ("$ProbedImage".Trim().ToLower()) {
    'debian' { return 'Debian' }
    'rhel'   { return 'RHEL' }
  }

  return $null
}

function Get-IpamVersionState {
  <#
    Describes how Target relates to Current using SemVer ordering, so prerelease suffixes
    (for example 4.0.0-preview) order correctly. Returns Unknown when either value is missing
    or cannot be parsed, letting callers fall back to their safe default.
  #>
  [OutputType([IpamVersionState])]
  param(
    [Parameter(Mandatory = $false)]
    [AllowNull()]
    [string]$Current,
    [Parameter(Mandatory = $false)]
    [AllowNull()]
    [string]$Target
  )

  $currentSemVer = $null
  $targetSemVer = $null

  if (-not [System.Management.Automation.SemanticVersion]::TryParse(($Current -replace '^v', ''), [ref]$currentSemVer)) {
    return [IpamVersionState]::Unknown
  }

  if (-not [System.Management.Automation.SemanticVersion]::TryParse(($Target -replace '^v', ''), [ref]$targetSemVer)) {
    return [IpamVersionState]::Unknown
  }

  if ($targetSemVer -eq $currentSemVer) { return [IpamVersionState]::Equal }
  if ($targetSemVer -gt $currentSemVer) { return [IpamVersionState]::Newer }

  return [IpamVersionState]::Older
}

function Get-IpamUpdateDecision {
  <#
    Whether an update may proceed, from the version the application runs (Current) and the version the
    update would deploy (Target):

    - Newer or Equal: Target is newer than Current, or the same
    - Older: Target is older than Current, so the update would roll the application back
    - Unknown: Target is an image without a version label, and Current is from before v4.0.0, whose
      images aren't labeled
    - Unverified: Current couldn't be determined, or Target couldn't be read while Current is v4.0.0 or
      later, so the update can't rule out rolling the application back
  #>
  param(
    [Parameter(Mandatory = $false)]
    [AllowNull()]
    [string]$Current,
    [Parameter(Mandatory = $false)]
    [AllowNull()]
    [string]$Target,
    [Parameter(Mandatory = $false)]
    [switch]$TargetIsImage
  )

  $state = Get-IpamVersionState -Current $Current -Target $Target

  if ($state -ne [IpamVersionState]::Unknown) {
    return "$state"
  }

  $currentSemVer = $null

  if (-not [System.Management.Automation.SemanticVersion]::TryParse(($Current -replace '^v', ''), [ref]$currentSemVer)) {
    return 'Unverified'
  }

  return ($TargetIsImage -and $currentSemVer.Major -lt 4) ? 'Unknown' : 'Unverified'
}

function Get-IpamImageReference {
  <#
    The parts of a container's image reference ('DOCKER|<registry>/<repository>:<tag>' or
    'DOCKER|<registry>/<repository>@<digest>'). As Docker reads it, the first path segment is the registry
    only when it looks like a host name, and a missing tag means 'latest'. Reference is what a registry
    serves the image by: its digest, or otherwise its tag. Pinned means it's anything but 'latest'.
  #>
  param(
    [Parameter(Mandatory = $true)]
    [string]$LinuxFxVersion
  )

  $imageRef = $LinuxFxVersion.Split('|', 2)[1]
  $digest = $null

  if ($imageRef.Contains('@')) {
    $imageRef, $digest = $imageRef -split '@', 2
  }

  $registry = $null
  $path = $imageRef
  $firstSegment = $imageRef.Split('/')[0]

  if ($imageRef.Contains('/') -and ($firstSegment -match '[.:]' -or $firstSegment -eq 'localhost')) {
    $registry = $firstSegment
    $path = $imageRef.Substring($firstSegment.Length + 1)
  }

  # A tag follows the last colon, unless that colon belongs to the registry's port
  $tagIndex = $path.LastIndexOf(':')

  if ($tagIndex -gt $path.LastIndexOf('/')) {
    $repository = $path.Substring(0, $tagIndex)
    $tag = $path.Substring($tagIndex + 1)
  }
  else {
    $repository = $path
    $tag = 'latest'
  }

  return [PSCustomObject]@{
    Registry   = $registry
    Repository = $repository
    Tag        = $tag
    Digest     = $digest
    Reference  = $digest ?? $tag
    Name       = "$($registry ? "$registry/" : '')$repository$($digest ? "@$digest" : ":$tag")"
    Pinned     = [bool]$digest -or $tag -ne 'latest'
    IsPublic   = $registry -in $IPAM_PUBLIC_ACR
  }
}

function Get-IpamStandardImage {
  <#
    The image an application should run for the update to maintain it: '<registry>/ipam:latest' for an App
    Service, or '<registry>/ipamfunc:latest' for a Function App, with a legacy or development public
    registry replaced by the official one. A pinned tag, the other application type's image and the legacy
    'ipam-func' (engine-only, run by Function Apps deployed before v3.0.0) all map to it. Returns $null for
    an image the update can't maintain: one without a registry, or in any other repository.
  #>
  param(
    [Parameter(Mandatory = $true)]
    $Image,
    [Parameter(Mandatory = $true)]
    [bool]$IsFunction
  )

  if (-not $Image.Registry -or $Image.Repository -notin 'ipam', 'ipamfunc', 'ipam-func') {
    return $null
  }

  $registry = $Image.IsPublic ? $IPAM_PUBLIC_ACR[0] : $Image.Registry
  $repository = $IsFunction ? 'ipamfunc' : 'ipam'

  return Get-IpamImageReference -LinuxFxVersion "DOCKER|${registry}/${repository}:latest"
}

function Get-IpamImageSwitch {
  <#
    For an application on a public registry whose image differs from the standard one, which
    configuration drift switches it to, whether that switch would roll the application back. Returns $null
    when no switch is planned, or the standard image, its version and one of these states:

    - Incompatible: the standard image can't read the database, which even -Force doesn't go past
    - Allowed: the standard image isn't older than the version the application runs, or -Force skips
      that comparison
    - Older: the standard image is older, or has no readable version while the application runs v4.0.0
      or later, as releases from v4.0.0 label their images
    - Unverified: the version the application runs couldn't be determined
  #>
  param(
    [Parameter(Mandatory = $true)]
    $Image,
    [Parameter(Mandatory = $true)]
    $Target,
    [Parameter(Mandatory = $false)]
    [AllowNull()]
    [string]$CurrentVersion,
    [Parameter(Mandatory = $false)]
    [AllowNull()]
    $RequiredSchema,
    [Parameter(Mandatory = $false)]
    [switch]$Force
  )

  if (-not $Image.IsPublic -or $Target.Name -eq $Image.Name) {
    return $null
  }

  $targetInfo = Get-RegistryImageInfo -Registry $Target.Registry -Repository $Target.Repository -Tag $Target.Reference
  $targetVersion = $targetInfo.Version
  $decision = Get-IpamUpdateDecision -Current $CurrentVersion -Target $targetVersion -TargetIsImage

  $currentSemVer = $null
  $currentKnown = [System.Management.Automation.SemanticVersion]::TryParse(("$CurrentVersion" -replace '^v', ''), [ref]$currentSemVer)

  $state = if (Test-IpamSchemaTooOld -Required $RequiredSchema -Target $targetInfo.Schema) {
    'Incompatible'
  }
  elseif ($Force) {
    'Allowed'
  }
  elseif (-not $currentKnown) {
    'Unverified'
  }
  elseif ($decision -in 'Older', 'Unverified') {
    'Older'
  }
  else {
    'Allowed'
  }

  return [PSCustomObject]@{
    Image         = $Image.Name
    TargetImage   = $Target.Name
    TargetVersion = $targetVersion
    State         = $state
  }
}

function Write-IpamUpdateStopped {
  <#
    Reports why the versions stopped the update, which happens before anything changes, and how to
    proceed. The caller exits.
  #>
  param(
    [Parameter(Mandatory = $true)]
    $Reason
  )

  Write-Section -Title "Azure IPAM Update Stopped"
  Write-Host "⚠️ $($Reason.Problem)" -ForegroundColor Yellow
  Write-Host "ℹ️ Nothing was changed; $($Reason.Advice)" -ForegroundColor Cyan
  Write-Host
  Write-LogFile -Message "Update stopped before any change: $($Reason.Problem)." -Level "WARNING"
}

function Get-UserConfirmation {
  param(
    [Parameter(Mandatory = $false)]
    [string]$Message,
    [Parameter(Mandatory = $true)]
    [string]$PromptText
  )

  if ($Message) {
    Write-Host $Message -ForegroundColor Yellow
  }

  do {
    $confirmation = Read-Host "$PromptText (Y/N)"
    switch ($confirmation.Trim().ToUpper()) {
      { $_ -in @("Y", "YES") } { Write-Host; return $true }
      { $_ -in @("N", "NO") }  { Write-Host; return $false }
      default { Write-Host "Invalid input. Please enter Y or N." -ForegroundColor Red }
    }
  } while ($true)
}

function Get-AppSettingValue {
  param(
    [Parameter(Mandatory = $true)]
    [AllowNull()]
    $AppSettings,
    [Parameter(Mandatory = $true)]
    [string]$Name
  )

  $setting = $AppSettings | Where-Object { $_.Name -eq $Name } | Select-Object -First 1
  return $setting ? $setting.Value : $null
}

function Get-IpamTargetSiteConfig {
  <#
    Site configuration a fresh deployment would produce today for the supplied shape.
    IMPORTANT: keep in sync with deploy/modules/appService.bicep + deploy/modules/functionApp.bicep.
  #>
  param(
    [Parameter(Mandatory = $true)]
    [string]$LinuxFxVersion,
    [Parameter(Mandatory = $true)]
    [bool]$IsFunction,
    [Parameter(Mandatory = $true)]
    [bool]$IsContainer,
    [Parameter(Mandatory = $true)]
    [string]$PythonVersion,
    [Parameter(Mandatory = $false)]
    [string]$ContainerImage
  )

  $target = [ordered]@{}

  if ($IsContainer) {
    # Containers pin the runtime inside the image, so only the image reference is ours to correct. The
    # caller decides which image the application should run, and when.
    $target['LinuxFxVersion'] = $ContainerImage ? "DOCKER|$ContainerImage" : $LinuxFxVersion
  }
  else {
    $target['LinuxFxVersion'] = "PYTHON|$PythonVersion"

    # Functions supply their own startup host; only App Service sets a command line.
    if (-not $IsFunction) {
      $target['AppCommandLine'] = 'bash ./init.sh 8000'
    }
  }

  $target['HealthCheckPath'] = '/api/status'

  return $target
}

function Get-IpamTargetAppSettingMap {
  <#
    Canonical app settings a fresh deployment would produce today for the supplied shape.
    Instance-specific settings (COSMOS_URL, storage, content share, App Insights) are
    deliberately excluded - they cannot be synthesized and are never touched.
    IMPORTANT: keep in sync with deploy/modules/appService.bicep + deploy/modules/functionApp.bicep.
  #>
  param(
    [Parameter(Mandatory = $true)]
    [AllowNull()]
    $AppSettings,
    [Parameter(Mandatory = $true)]
    [bool]$IsFunction,
    [Parameter(Mandatory = $true)]
    [bool]$IsContainer,
    [Parameter(Mandatory = $true)]
    [bool]$RunFromPackage,
    [Parameter(Mandatory = $true)]
    [string]$AzureCloud
  )

  $keyVaultUri = Get-AppSettingValue -AppSettings $AppSettings -Name 'KEYVAULT_URL'

  $target = [ordered]@{
    AZURE_ENV                           = $AzureCloud
    MANAGED_IDENTITY_ID                 = "@Microsoft.KeyVault(SecretUri=${keyVaultUri}secrets/IDENTITY-ID/)"
    UI_APP_ID                           = "@Microsoft.KeyVault(SecretUri=${keyVaultUri}secrets/UI-ID/)"
    ENGINE_APP_ID                       = "@Microsoft.KeyVault(SecretUri=${keyVaultUri}secrets/ENGINE-ID/)"
    ENGINE_APP_SECRET                   = "@Microsoft.KeyVault(SecretUri=${keyVaultUri}secrets/ENGINE-SECRET/)"
    TENANT_ID                           = "@Microsoft.KeyVault(SecretUri=${keyVaultUri}secrets/TENANT-ID/)"
    WEBSITE_HEALTHCHECK_MAXPINGFAILURES = '2'
  }

  if ($IsFunction) {
    $target['FUNCTIONS_EXTENSION_VERSION'] = '~4'
  }

  if ($IsContainer) {
    if (-not $IsFunction) {
      $target['WEBSITE_ENABLE_SYNC_UPDATE_SITE'] = 'true'
    }

    if ($IsFunction) {
      $target['WEBSITES_ENABLE_APP_SERVICE_STORAGE'] = 'false'
    }
  }
  else {
    if ($IsFunction) {
      $target['FUNCTIONS_WORKER_RUNTIME'] = 'python'
    }

    if ($RunFromPackage) {
      $target['WEBSITE_RUN_FROM_PACKAGE'] = '1'
    }
    else {
      $target['SCM_DO_BUILD_DURING_DEPLOYMENT'] = 'true'
    }
  }

  # Trust store is a property of the cloud, not of the deployment shape
  if ($AzureCloud -eq 'AZURE_US_GOV_SECRET') {
    $target['WEBSITES_INCLUDE_CLOUD_CERTS'] = 'true'
  }

  return $target
}

function Get-IpamRetiredSettingMap {
  <#
    Settings that deployments from before v3.0.0 used and the engine no longer needs, each with the value
    it must hold for its removal to leave the application unchanged. CLIENT_ID and CLIENT_SECRET take
    precedence over ENGINE_APP_ID and ENGINE_APP_SECRET, so each is removed only when it matches the
    value its replacement holds once converged. COSMOS_KEY is removed only when the managed identity has
    Cosmos DB access and the setting holds the reference those templates created.
  #>
  param(
    [Parameter(Mandatory = $true)]
    [AllowNull()]
    $AppSettings,
    [Parameter(Mandatory = $true)]
    $TargetAppSettings,
    [Parameter(Mandatory = $false)]
    [string]$CosmosKeyReference
  )

  $retired = [ordered]@{}
  $liveNames = @($AppSettings | ForEach-Object { $_.Name })

  foreach ($pair in @(@('CLIENT_ID', 'ENGINE_APP_ID'), @('CLIENT_SECRET', 'ENGINE_APP_SECRET'))) {
    $retired[$pair[0]] = ($pair[1] -in $liveNames) ? (Get-AppSettingValue -AppSettings $AppSettings -Name $pair[1]) : $TargetAppSettings[$pair[1]]
  }

  if ($CosmosKeyReference) {
    $retired['COSMOS_KEY'] = $CosmosKeyReference
  }

  return $retired
}

function Get-IpamSiteDrift {
  <#
    Compares a single site (production or staging slot) against the supplied target state.
    Existing values are NEVER overwritten - only entirely missing settings are added. Only
    shape-conditional settings, and retired settings holding the value supplied for them, may
    be removed.
  #>
  param(
    [Parameter(Mandatory = $true)]
    $Site,
    [Parameter(Mandatory = $true)]
    $TargetSiteConfig,
    [Parameter(Mandatory = $true)]
    $TargetAppSettings,
    [Parameter(Mandatory = $false)]
    [System.Collections.IDictionary]$RetiredSettings = @{}
  )

  $configChanges = [ordered]@{}

  foreach ($key in $TargetSiteConfig.Keys) {
    $current = $Site.SiteConfig.$key
    $desired = $TargetSiteConfig[$key]

    if ($current -ne $desired) {
      $configChanges[$key] = [PSCustomObject]@{ Current = $current; Target = $desired }
    }
  }

  $liveNames = @($Site.SiteConfig.AppSettings | ForEach-Object { $_.Name })

  $addSettings = [ordered]@{}

  foreach ($key in $TargetAppSettings.Keys) {
    if ($key -notin $liveNames) {
      $addSettings[$key] = $TargetAppSettings[$key]
    }
  }

  $removeSettings = @(
    $IPAM_SHAPE_APP_SETTINGS | Where-Object { ($_ -in $liveNames) -and ($_ -notin $TargetAppSettings.Keys) }
  )

  # A customized value is kept, so the comparison is exact
  foreach ($key in $RetiredSettings.Keys) {
    if (($key -in $liveNames) -and ((Get-AppSettingValue -AppSettings $Site.SiteConfig.AppSettings -Name $key) -ceq $RetiredSettings[$key])) {
      $removeSettings += $key
    }
  }

  return [PSCustomObject]@{
    ConfigChanges  = $configChanges
    AddSettings    = $addSettings
    RemoveSettings = $removeSettings
    HasDrift       = (($configChanges.Count -gt 0) -or ($addSettings.Count -gt 0) -or ($removeSettings.Count -gt 0))
  }
}

function Invoke-IpamSiteConvergence {
  <#
    Applies the supplied drift to one site. Site configuration is written directly against the
    site's 'web' configuration - omitted properties are left unchanged - rather than round
    tripping the site object, which does not reliably carry every SiteConfig property.
  #>
  param(
    [Parameter(Mandatory = $true)]
    $Site,
    [Parameter(Mandatory = $true)]
    $Drift,
    [Parameter(Mandatory = $true)]
    [string]$AppName,
    [Parameter(Mandatory = $true)]
    [string]$ResourceGroupName,
    [Parameter(Mandatory = $false)]
    [string]$Slot
  )

  $armPropertyNames = @{
    LinuxFxVersion  = 'linuxFxVersion'
    AppCommandLine  = 'appCommandLine'
    HealthCheckPath = 'healthCheckPath'
  }

  if ($Drift.ConfigChanges.Count -gt 0) {
    if ($Slot) {
      $resourceType = "Microsoft.Web/sites/slots/config"
      $resourceName = "${AppName}/${Slot}/web"
    }
    else {
      $resourceType = "Microsoft.Web/sites/config"
      $resourceName = "${AppName}/web"
    }

    $properties = @{}

    foreach ($key in $Drift.ConfigChanges.Keys) {
      $properties[$armPropertyNames[$key]] = $Drift.ConfigChanges[$key].Target
    }

    Set-AzResource `
      -ResourceGroupName $ResourceGroupName `
      -ResourceType $resourceType `
      -ResourceName $resourceName `
      -ApiVersion "2023-12-01" `
      -Properties $properties `
      -Force `
      | Out-Null
  }

  if (($Drift.AddSettings.Count -gt 0) -or ($Drift.RemoveSettings.Count -gt 0)) {
    $settings = @{}
    $Site.SiteConfig.AppSettings | ForEach-Object { $settings[$_.Name] = $_.Value }

    foreach ($key in $Drift.AddSettings.Keys) {
      $settings[$key] = $Drift.AddSettings[$key]
    }

    foreach ($key in $Drift.RemoveSettings) {
      $settings.Remove($key)
    }

    if ($Slot) {
      Set-AzWebAppSlot -ResourceGroupName $ResourceGroupName -Name $AppName -Slot $Slot -AppSettings $settings | Out-Null
    }
    else {
      Set-AzWebApp -ResourceGroupName $ResourceGroupName -Name $AppName -AppSettings $settings | Out-Null
    }
  }
}

function Switch-IpamContainerImage {
  <#
    Points production, and the staging slot when there is one, at a container image. Changing the image
    recycles a running application, which pulls it, and leaves a stopped one stopped.
  #>
  param(
    [Parameter(Mandatory = $true)]
    $ExistingApp,
    [Parameter(Mandatory = $true)]
    [string]$AppName,
    [Parameter(Mandatory = $true)]
    [string]$ResourceGroupName,
    [Parameter(Mandatory = $true)]
    [string]$Image
  )

  $drift = [PSCustomObject]@{
    ConfigChanges  = [ordered]@{ LinuxFxVersion = [PSCustomObject]@{ Current = $ExistingApp.SiteConfig.LinuxFxVersion; Target = "DOCKER|$Image" } }
    AddSettings    = [ordered]@{}
    RemoveSettings = @()
  }

  Write-Host "🔧 Switching the application to " -ForegroundColor Cyan -NoNewline
  Write-Host $Image -ForegroundColor White -NoNewline

  Invoke-IpamSiteConvergence -Site $ExistingApp -Drift $drift -AppName $AppName -ResourceGroupName $ResourceGroupName

  $slot = Get-AzWebAppSlot -ResourceGroupName $ResourceGroupName -Name $AppName -Slot $IPAM_SLOT_NAME -ErrorAction SilentlyContinue

  if ($slot) {
    Invoke-IpamSiteConvergence -Site $slot -Drift $drift -AppName $AppName -ResourceGroupName $ResourceGroupName -Slot $IPAM_SLOT_NAME
  }

  Write-Host " ✅ Done" -ForegroundColor Green
}

function Resolve-IpamManagedIdentityId {
  <#
    Picks Azure IPAM's user-assigned managed identity from those assigned to an app. The deployment
    templates make it the app's Key Vault reference identity, and an app with a single user-assigned
    identity uses that one. Returns the identity's resource ID as the app lists it, or the reason it
    can't be determined. Makes no Azure calls.
  #>
  param(
    [Parameter(Mandatory = $false)]
    [string[]]$AssignedIdentityIds,
    [Parameter(Mandatory = $false)]
    [string]$KeyVaultReferenceIdentity
  )

  $assigned = @($AssignedIdentityIds | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })

  if ($assigned.Count -eq 0) {
    return [PSCustomObject]@{ Id = $null; Reason = "no user-assigned managed identity was found" }
  }

  # ARM capitalizes resource IDs differently between properties (resourceGroups and resourcegroups)
  $match = $assigned | Where-Object { $_ -ieq $KeyVaultReferenceIdentity } | Select-Object -First 1

  if ($match) {
    return [PSCustomObject]@{ Id = $match; Reason = '' }
  }

  if ($assigned.Count -eq 1) {
    return [PSCustomObject]@{ Id = $assigned[0]; Reason = '' }
  }

  return [PSCustomObject]@{
    Id     = $null
    Reason = "more than one user-assigned managed identity is assigned and none is the Key Vault reference identity"
  }
}

function Get-IpamSlotContext {
  <#
    Preflight for staging-slot creation. Returns a context describing whether the slot can be
    created and, when it can, everything update/main.bicep needs in order to create it.
    Never throws - an unsupported deployment reports Supported = $false with a reason.
  #>
  param(
    [Parameter(Mandatory = $true)]
    $ExistingApp,
    [Parameter(Mandatory = $true)]
    [string]$AppName,
    [Parameter(Mandatory = $true)]
    [string]$ResourceGroupName,
    [Parameter(Mandatory = $true)]
    [bool]$IsFunction,
    [Parameter(Mandatory = $true)]
    [bool]$IsContainer,
    [Parameter(Mandatory = $true)]
    [string]$TargetLinuxFxVersion,
    [Parameter(Mandatory = $false)]
    [bool]$ForceRunFromPackage
  )

  $UNSUPPORTED_TIERS = @('Free', 'Shared', 'Basic', 'Dynamic')

  $unsupported = {
    param([string]$Reason)
    return [PSCustomObject]@{ Supported = $false; Reason = $Reason }
  }

  # Verify the App Service Plan tier supports deployment slots
  $planResource = Get-AzResource -ResourceId $ExistingApp.ServerFarmId -ExpandProperties -ErrorAction SilentlyContinue

  if (-not $planResource) {
    return & $unsupported "App Service Plan could not be resolved"
  }

  $planTier = $planResource.Sku.tier
  if ([string]::IsNullOrWhiteSpace($planTier)) { $planTier = $planResource.Sku.Tier }

  if ($planTier -in $UNSUPPORTED_TIERS) {
    return & $unsupported "the '$planTier' tier does not support deployment slots (requires Standard or higher)"
  }

  # Get-AzWebApp leaves KeyVaultReferenceIdentity and AcrUseManagedIdentityCreds empty, so read them from ARM
  $siteResource = Get-AzResource -ResourceId $ExistingApp.Id -ExpandProperties -ErrorAction SilentlyContinue
  $webConfig = Get-AzResource -ResourceId "$($ExistingApp.Id)/config/web" -ExpandProperties -ErrorAction SilentlyContinue

  if (-not $siteResource -or -not $webConfig) {
    return & $unsupported "the app's configuration could not be read"
  }

  # The slot reuses Azure IPAM's user-assigned managed identity for Key Vault, Cosmos DB and ACR
  $identity = Resolve-IpamManagedIdentityId `
    -AssignedIdentityIds @($ExistingApp.Identity.UserAssignedIdentities.Keys) `
    -KeyVaultReferenceIdentity $siteResource.Properties.keyVaultReferenceIdentity

  if (-not $identity.Id) {
    return & $unsupported $identity.Reason
  }

  $managedIdentityId = $identity.Id
  $miResource = Get-AzResource -ResourceId $managedIdentityId -ExpandProperties -ErrorAction SilentlyContinue
  $managedIdentityClientId = $miResource.Properties.clientId

  if ([string]::IsNullOrWhiteSpace($managedIdentityClientId)) {
    return & $unsupported "the managed identity client ID could not be resolved"
  }

  # Verify the baseline app settings are present (non-standard deployments are skipped)
  $appSettings = $ExistingApp.SiteConfig.AppSettings

  $cosmosDbUri   = Get-AppSettingValue -AppSettings $appSettings -Name 'COSMOS_URL'
  $databaseName  = Get-AppSettingValue -AppSettings $appSettings -Name 'DATABASE_NAME'
  $containerName = Get-AppSettingValue -AppSettings $appSettings -Name 'CONTAINER_NAME'
  $keyVaultUri   = Get-AppSettingValue -AppSettings $appSettings -Name 'KEYVAULT_URL'
  $azureEnv      = Get-AppSettingValue -AppSettings $appSettings -Name 'AZURE_ENV'

  $missingSettings = @()
  if ([string]::IsNullOrWhiteSpace($cosmosDbUri))   { $missingSettings += 'COSMOS_URL' }
  if ([string]::IsNullOrWhiteSpace($keyVaultUri))   { $missingSettings += 'KEYVAULT_URL' }
  if ([string]::IsNullOrWhiteSpace($databaseName))  { $missingSettings += 'DATABASE_NAME' }
  if ([string]::IsNullOrWhiteSpace($containerName)) { $missingSettings += 'CONTAINER_NAME' }

  if ($missingSettings.Count -gt 0) {
    return & $unsupported "baseline app settings are missing ($($missingSettings -join ', '))"
  }

  $azureCloud = [string]::IsNullOrWhiteSpace($azureEnv) ? 'AZURE_PUBLIC' : $azureEnv

  # Derived from the cloud, as deploy/modules/*.bicep does. Reading the live setting would be
  # wrong here because this runs before production converges.
  $runFromPackage = ($azureCloud -eq 'AZURE_US_GOV_SECRET') -or $ForceRunFromPackage

  # Mirror production's ACR authentication method (managed identity vs admin/anonymous)
  # rather than inferring it from the registry name.
  $acrUseManagedIdentity = [bool]$webConfig.Properties.acrUseManagedIdentityCreds

  # The slot pulls its image with Azure IPAM's managed identity, which is only known to be able to when
  # production does too. The setting holds a client ID, or nothing for the system-assigned identity, which a
  # slot can't share.
  if ($IsContainer -and $acrUseManagedIdentity -and $webConfig.Properties.acrUserManagedIdentityID -ne $managedIdentityClientId) {
    return & $unsupported "the app pulls its container image with an identity other than Azure IPAM's managed identity"
  }

  $prodSubnetId = $ExistingApp.VirtualNetworkSubnetId
  $hasVnet = -not [string]::IsNullOrWhiteSpace($prodSubnetId)

  return [PSCustomObject]@{
    Supported  = $true
    Reason     = ''
    HasVnet    = $hasVnet
    SubnetId   = $prodSubnetId
    AzureCloud = $azureCloud
    Location   = $ExistingApp.Location
    PlanTier   = $planTier
    ResourceDetails = @{
      appServiceName          = $AppName
      appServiceRG            = $ResourceGroupName
      appServicePlanId        = $ExistingApp.ServerFarmId
      managedIdentityId       = $managedIdentityId
      managedIdentityClientId = $managedIdentityClientId
      cosmosDbUri             = $cosmosDbUri
      databaseName            = $databaseName
      containerName           = $containerName
      keyVaultUri             = $keyVaultUri
      linuxFxVersion          = $TargetLinuxFxVersion
      isFunction              = $IsFunction
      deployAsContainer       = $IsContainer
      acrUseManagedIdentity   = $acrUseManagedIdentity
      runFromPackage          = $runFromPackage
    }
  }
}

function New-IpamStagingSlot {
  <#
    Creates the 'staging' slot from update/main.bicep, mirroring production (runtime stack,
    vNet) and enforcing only the PRESENCE of baseline app settings.

    Failure is non-fatal: it warns and returns so the production update can still proceed.
  #>
  param(
    [Parameter(Mandatory = $true)]
    $SlotContext
  )

  try {
    $bicepPath = Join-Path -Path $ROOT_DIR -ChildPath "update" -AdditionalChildPath "main.bicep"

    if (-not (Test-Path -Path $bicepPath)) {
      Write-Host "⚠️ Infrastructure template not found at '$bicepPath'; skipping slot creation" -ForegroundColor Yellow
      return
    }

    $hasVnet = $SlotContext.HasVnet
    $prodSubnetId = $SlotContext.SubnetId

    $deploymentParameters = @{
      location        = $SlotContext.Location
      azureCloud      = $SlotContext.AzureCloud
      replicateVnet   = $true
      resourceDetails = $SlotContext.ResourceDetails
    }

    $deployment = $null
    $vnetManual = $false

    Write-Host "🚀 Creating the '$IPAM_SLOT_NAME' slot (this may take a few minutes)..." -ForegroundColor Cyan -NoNewline

    # Capture the Azure deployment debug stream to the debug log when -Debug is set
    $DebugPreference = $debugSetting

    try {
      $deployment = New-AzSubscriptionDeployment `
        -Name "ipamSlotMigrate-$(Get-Date -Format `"yyyyMMddhhmmsstt`")" `
        -Location $SlotContext.Location `
        -TemplateFile $bicepPath `
        -TemplateParameterObject $deploymentParameters `
        -ErrorAction Stop 5>$($DEBUG_MODE ? $debugLog : $null)
    }
    catch {
      $deployError = $_

      # Only fall back to a bare slot when the failure is actually vNet/subnet related
      # (e.g. missing subnet join permission or delegation). Any other failure — such as
      # insufficient subscription-scope deployment rights — is a genuine failure and is
      # surfaced as-is rather than masked behind a misleading vNet retry.
      $isVnetFailure = $hasVnet -and ($deployError.ToString() -match 'subnet|virtualnetwork|delegat')

      if ($isVnetFailure) {
        Write-Host " ⚠️ Retrying without vNet integration" -ForegroundColor Yellow
        Write-LogFile -Message "Slot deployment failed; retrying without vNet integration." -Level "ERROR" -ErrorRecord $deployError

        $deploymentParameters.replicateVnet = $false
        $vnetManual = $true

        Write-Host "🚀 Creating the '$IPAM_SLOT_NAME' slot (this may take a few minutes)..." -ForegroundColor Cyan -NoNewline

        $deployment = New-AzSubscriptionDeployment `
          -Name "ipamSlotMigrate-$(Get-Date -Format `"yyyyMMddhhmmsstt`")" `
          -Location $SlotContext.Location `
          -TemplateFile $bicepPath `
          -TemplateParameterObject $deploymentParameters `
          -ErrorAction Stop 5>$($DEBUG_MODE ? $debugLog : $null)
      }
      else {
        throw $deployError
      }
    }

    $DebugPreference = 'SilentlyContinue'

    Write-Host " ✅ Created" -ForegroundColor Green

    # vNet replication outcome / manual remediation guidance
    if ($hasVnet) {
      $vnetReplicated = -not $vnetManual -and [bool]$deployment.Outputs.vnetReplicated.Value

      if ($vnetReplicated) {
        Write-Host "  ✅ vNet integration replicated to the staging slot" -ForegroundColor Green
      }
      else {
        # Break the subnet resource ID into friendly parts for display; the full ID goes to the log
        $subnetParts = [ordered]@{}
        if ($prodSubnetId -match '/subscriptions/(?<sub>[^/]+)/resourceGroups/(?<rg>[^/]+)/providers/Microsoft\.Network/virtualNetworks/(?<vnet>[^/]+)/subnets/(?<subnet>[^/]+)') {
          $subnetParts['Subscription']    = $Matches['sub']
          $subnetParts['Resource Group']  = $Matches['rg']
          $subnetParts['Virtual Network'] = $Matches['vnet']
          $subnetParts['Subnet']          = $Matches['subnet']
        }

        Write-Host
        Write-Host "⚠️ vNet integration was not applied to the slot automatically." -ForegroundColor Yellow
        Write-Host "   To make the slot swap-ready, manually add regional vNet integration" -ForegroundColor Yellow
        Write-Host "   to the '$IPAM_SLOT_NAME' slot using the subnet below:" -ForegroundColor Yellow
        Write-Host

        if ($subnetParts.Count -gt 0) {
          foreach ($part in $subnetParts.GetEnumerator()) {
            Write-Host ("     {0,-16}: " -f $part.Key) -ForegroundColor Cyan -NoNewline
            Write-Host $part.Value -ForegroundColor White
          }
        }
        else {
          Write-Host "     $prodSubnetId" -ForegroundColor Cyan
        }

        Write-Host
        Write-Host "   Guidance: " -ForegroundColor Yellow -NoNewline
        Write-Host "https://azure.github.io/ipam/#/update/README?id=virtual-network-integration-on-the-staging-slot" -ForegroundColor Cyan
        Write-Host "   The full subnet resource ID has been written to the log." -ForegroundColor Gray

        # Verbose detail for the log
        Write-LogFile -Message "vNet integration was not applied to the '$IPAM_SLOT_NAME' slot automatically." -Level "WARNING"
        Write-LogFile -Message "To make the slot swap-ready, manually add regional vNet integration using subnet: $prodSubnetId" -Level "WARNING"
      }
    }
  }
  catch {
    # Slot creation is best-effort: never block the core production update
    Write-Host " ❌ Failed" -ForegroundColor Red
    Write-LogFile -Message "Staging slot creation failed (non-fatal): $($_.Exception.Message)" -Level "ERROR" -ErrorRecord $_

    Write-Host "  ⚠️ The staging slot could not be created." -ForegroundColor Yellow
    Write-Host "     The application update will continue — only this step was skipped." -ForegroundColor Yellow
    Write-Host "     This is most often caused by insufficient deployment permissions at the" -ForegroundColor Yellow
    Write-Host "     subscription scope. Review the prerequisites, or re-run with -SkipInfraUpdate" -ForegroundColor Yellow
    Write-Host "     to bypass this step entirely." -ForegroundColor Yellow
    Write-Host
    Write-Host ("     {0,-13}: " -f 'Prerequisites') -ForegroundColor Yellow -NoNewline
    Write-Host "https://azure.github.io/ipam/#/update/README?id=prerequisites" -ForegroundColor Cyan
    Write-Host ("     {0,-13}: " -f 'Detail Log') -ForegroundColor Yellow -NoNewline
    Write-Host $logFile -ForegroundColor Gray
  }
}

function Get-IpamReferenceIdentityProblem {
  <#
    Checks that a site uses Azure IPAM's managed identity for Key Vault references. Switching the Key Vault
    to Azure RBAC gives only that identity access, so a site using another identity, such as its
    system-assigned one, would stop resolving its secrets. Returns the reason it can't be switched, or $null.
    Makes no Azure calls.
  #>
  param(
    [Parameter(Mandatory = $true)]
    [string]$Site,
    [Parameter(Mandatory = $false)]
    [string]$ReferenceIdentity,
    [Parameter(Mandatory = $true)]
    [string]$IdentityId
  )

  if ([string]::IsNullOrWhiteSpace($ReferenceIdentity)) {
    return "the identity $Site uses for Key Vault references couldn't be read"
  }

  # ARM capitalizes resource IDs differently between properties (resourceGroups and resourcegroups)
  if ($ReferenceIdentity -ieq $IdentityId) {
    return $null
  }

  $used = $ReferenceIdentity -ieq 'SystemAssigned' ? 'its system-assigned identity' : "the identity '$($ReferenceIdentity.Split('/')[-1])'"

  return "$Site uses $used for Key Vault references rather than Azure IPAM's managed identity"
}

function Get-IpamIdentityContext {
  <#
    Preflight for giving Azure IPAM's managed identity the Key Vault and Cosmos DB access a current
    deployment has. Returns what update/main.bicep needs, read from the app's settings, the managed
    identity, the Key Vault and the Cosmos DB account. The app, and its staging slot if it has one, must
    use that identity for Key Vault references. Never throws - when any of this can't be found or
    confirmed, it reports Supported = $false with the reason.
  #>
  param(
    [Parameter(Mandatory = $true)]
    $ExistingApp,
    [Parameter(Mandatory = $false)]
    $Slot
  )

  $unsupported = {
    param([string]$Reason)
    return [PSCustomObject]@{ Supported = $false; Reason = $Reason }
  }

  try {
    $appSettings = $ExistingApp.SiteConfig.AppSettings
    $keyVaultUri = $null
    $cosmosDbUri = $null

    if (-not [System.Uri]::TryCreate((Get-AppSettingValue -AppSettings $appSettings -Name 'KEYVAULT_URL'), 'Absolute', [ref]$keyVaultUri)) {
      return & $unsupported "the KEYVAULT_URL setting doesn't hold a Key Vault URL"
    }

    if (-not [System.Uri]::TryCreate((Get-AppSettingValue -AppSettings $appSettings -Name 'COSMOS_URL'), 'Absolute', [ref]$cosmosDbUri)) {
      return & $unsupported "the COSMOS_URL setting doesn't hold a Cosmos DB URL"
    }

    # Get-AzWebApp leaves KeyVaultReferenceIdentity empty, so it's read from ARM
    $siteResource = Get-AzResource -ResourceId $ExistingApp.Id -ExpandProperties -ErrorAction SilentlyContinue

    if (-not $siteResource) {
      return & $unsupported "the app's configuration couldn't be read"
    }

    $identity = Resolve-IpamManagedIdentityId `
      -AssignedIdentityIds @($ExistingApp.Identity.UserAssignedIdentities.Keys) `
      -KeyVaultReferenceIdentity $siteResource.Properties.keyVaultReferenceIdentity

    if (-not $identity.Id) {
      return & $unsupported $identity.Reason
    }

    $problem = Get-IpamReferenceIdentityProblem `
      -Site 'the app' `
      -ReferenceIdentity $siteResource.Properties.keyVaultReferenceIdentity `
      -IdentityId $identity.Id

    if (-not $problem -and $Slot) {
      $slotResource = Get-AzResource -ResourceId $Slot.Id -ExpandProperties -ErrorAction SilentlyContinue

      $problem = Get-IpamReferenceIdentityProblem `
        -Site 'the staging slot' `
        -ReferenceIdentity $slotResource.Properties.keyVaultReferenceIdentity `
        -IdentityId $identity.Id
    }

    if ($problem) {
      return & $unsupported $problem
    }

    $identityResource = Get-AzResource -ResourceId $identity.Id -ExpandProperties -ErrorAction SilentlyContinue

    if ([string]::IsNullOrWhiteSpace($identityResource.Properties.principalId) -or [string]::IsNullOrWhiteSpace($identityResource.Properties.clientId)) {
      return & $unsupported "the managed identity couldn't be read"
    }

    # Both are found by name across the subscription, as either can be in another resource group.
    # Searching can't expand properties, so the Key Vault is then read by its ID.
    $keyVaultName = $keyVaultUri.Host.Split('.')[0]
    $keyVault = @(Get-AzResource -ResourceType 'Microsoft.KeyVault/vaults' -Name $keyVaultName -ErrorAction SilentlyContinue |
      Where-Object { $_.Name -eq $keyVaultName })

    if ($keyVault.Count -ne 1) {
      return & $unsupported "the Key Vault '$keyVaultName' wasn't found in this subscription"
    }

    $keyVault = Get-AzResource -ResourceId $keyVault[0].ResourceId -ExpandProperties -ErrorAction SilentlyContinue

    if (-not $keyVault) {
      return & $unsupported "the Key Vault '$keyVaultName' couldn't be read"
    }

    $cosmosAccountName = $cosmosDbUri.Host.Split('.')[0]
    $cosmosAccount = @(Get-AzResource -ResourceType 'Microsoft.DocumentDB/databaseAccounts' -Name $cosmosAccountName -ErrorAction SilentlyContinue |
      Where-Object { $_.Name -eq $cosmosAccountName })

    if ($cosmosAccount.Count -ne 1) {
      return & $unsupported "the Cosmos DB account '$cosmosAccountName' wasn't found in this subscription"
    }

    return [PSCustomObject]@{
      Supported        = $true
      Reason           = ''
      IdentityName     = $identityResource.Name
      KeyVaultName     = $keyVault.Name
      KeyVaultUsesRbac = [bool]$keyVault.Properties.enableRbacAuthorization
      Identity         = @{
        principalId       = $identityResource.Properties.principalId
        clientId          = $identityResource.Properties.clientId
        keyVaultName      = $keyVault.Name
        keyVaultRG        = $keyVault.ResourceGroupName
        cosmosAccountName = $cosmosAccount[0].Name
        cosmosAccountRG   = $cosmosAccount[0].ResourceGroupName
      }
    }
  }
  catch {
    Write-LogFile -Message "Unable to read the managed identity, Key Vault or Cosmos DB account." -Level "WARNING" -ErrorRecord $_
    return & $unsupported "the managed identity, Key Vault or Cosmos DB account couldn't be read"
  }
}

function Grant-IpamIdentityAccess {
  <#
    Gives Azure IPAM's managed identity the Key Vault and Cosmos DB access a current deployment has, from
    update/main.bicep. It runs before any application setting changes, so a failure leaves the
    application unchanged, and running the update again deploys it again. Reports a failure with
    guidance and returns $false, for the caller to stop.
  #>
  param(
    [Parameter(Mandatory = $true)]
    $IdentityContext,
    [Parameter(Mandatory = $true)]
    [string]$Location
  )

  $bicepPath = Join-Path -Path $ROOT_DIR -ChildPath "update" -AdditionalChildPath "main.bicep"

  Write-Host "🔧 Granting the managed identity access to Key Vault and Cosmos DB..." -ForegroundColor Cyan -NoNewline

  # Capture the Azure deployment debug stream to the debug log when -Debug is set
  $DebugPreference = $debugSetting

  try {
    New-AzSubscriptionDeployment `
      -Name "ipamIdentityUpdate-$(Get-Date -Format 'yyyyMMddhhmmsstt')" `
      -Location $Location `
      -TemplateFile $bicepPath `
      -TemplateParameterObject @{ location = $Location; identity = $IdentityContext.Identity } `
      -ErrorAction Stop 5>$($DEBUG_MODE ? $debugLog : $null) `
      | Out-Null
  }
  catch {
    Write-Host " ❌ Failed" -ForegroundColor Red
    Write-LogFile -Message "Granting the managed identity access to Key Vault and Cosmos DB failed." -Level "ERROR" -ErrorRecord $_

    Write-Host "⚠️ $($_.Exception.Message)" -ForegroundColor Yellow
    Write-Host "ℹ️ The application's configuration wasn't changed; once the problem is resolved, run the update again" -ForegroundColor Cyan
    Write-Host "   Guidance: " -ForegroundColor Cyan -NoNewline
    Write-Host "https://azure.github.io/ipam/#/update/README?id=managed-identity-access-failed" -ForegroundColor Cyan
    Write-Host

    return $false
  }
  finally {
    $DebugPreference = 'SilentlyContinue'
  }

  Write-Host " ✅ Done" -ForegroundColor Green

  return $true
}
function Get-IpamZipVersionInfo {
  <#
    Reads the engine's app/version.json out of a ZIP Deploy archive: the release it holds (app) and the
    Python version its wheels were built against (python), which can differ from this checkout's.
    Returns $null when the archive has no readable version file.
  #>
  param(
    [Parameter(Mandatory = $true)]
    [System.IO.FileInfo]$ZipFilePath
  )

  $archive = $null

  try {
    $archive = [System.IO.Compression.ZipFile]::OpenRead($ZipFilePath.FullName)
    $entry = $archive.GetEntry('app/version.json')

    if (-not $entry) {
      Write-LogFile -Message "ZIP archive '$($ZipFilePath.Name)' contains no 'app/version.json'." -Level "WARNING"
      return $null
    }

    $reader = New-Object System.IO.StreamReader($entry.Open())

    try {
      return ($reader.ReadToEnd() | ConvertFrom-Json)
    }
    finally {
      $reader.Dispose()
    }
  }
  catch {
    Write-LogFile -Message "Unable to read 'app/version.json' from '$($ZipFilePath.Name)'." -Level "WARNING"
    return $null
  }
  finally {
    if ($archive) {
      $archive.Dispose()
    }
  }
}

function Get-IpamDriftPlan {
  <#
    Compares the deployment against what a fresh deployment would produce today and returns
    every difference, along with the state needed to remediate it. Detection is read-only.
  #>
  param(
    [Parameter(Mandatory = $true)]
    $ExistingApp,
    [Parameter(Mandatory = $true)]
    [string]$AppName,
    [Parameter(Mandatory = $true)]
    [string]$ResourceGroupName,
    [Parameter(Mandatory = $true)]
    [bool]$IsFunction,
    [Parameter(Mandatory = $true)]
    [bool]$IsContainer,
    [Parameter(Mandatory = $false)]
    [System.IO.FileInfo]$ZipFilePath,
    [Parameter(Mandatory = $false)]
    [string]$DeployedPythonVersion,
    [Parameter(Mandatory = $false)]
    [bool]$ForceRunFromPackage,
    [Parameter(Mandatory = $false)]
    [switch]$SkipInfra,
    [Parameter(Mandatory = $false)]
    [string]$ContainerImage,
    [Parameter(Mandatory = $false)]
    [string]$DeferredImage
  )

  $engineVersionFile = Join-Path -Path $ROOT_DIR -ChildPath 'engine' -AdditionalChildPath 'app', 'version.json'
  $pythonVersion = $(Get-Content -Path $engineVersionFile | ConvertFrom-Json).python

  # The code being deployed was built against its own Python version, taken from its archive or, when the
  # archive isn't downloaded, from its release. Honoring it lets drift retarget LinuxFxVersion so the
  # runtime and the code agree.
  if ($ZipFilePath) {
    $DeployedPythonVersion = (Get-IpamZipVersionInfo -ZipFilePath $ZipFilePath).python
  }

  if ($DeployedPythonVersion -match '^\d+\.\d+$') {
    if ($DeployedPythonVersion -ne $pythonVersion) {
      Write-LogFile -Message "The code being deployed targets Python $DeployedPythonVersion, checkout expects $pythonVersion. Using the deployed code's value." -Level "WARNING"
    }

    $pythonVersion = $DeployedPythonVersion
  }
  elseif ($DeployedPythonVersion) {
    Write-LogFile -Message "Ignoring malformed Python version '$DeployedPythonVersion' for the code being deployed; using $pythonVersion." -Level "WARNING"
  }

  $appSettings = $ExistingApp.SiteConfig.AppSettings

  $azureCloud = Get-AppSettingValue -AppSettings $appSettings -Name 'AZURE_ENV'
  if ([string]::IsNullOrWhiteSpace($azureCloud)) { $azureCloud = 'AZURE_PUBLIC' }

  # Derived from the cloud, exactly as deploy/modules/*.bicep does - not from the live setting,
  # so an internet-restricted deployment converges onto the run-from-package model.
  $runFromPackage = ($azureCloud -eq 'AZURE_US_GOV_SECRET') -or $ForceRunFromPackage

  $targetSiteConfig = Get-IpamTargetSiteConfig `
    -LinuxFxVersion $ExistingApp.SiteConfig.LinuxFxVersion `
    -IsFunction $IsFunction `
    -IsContainer $IsContainer `
    -PythonVersion $pythonVersion `
    -ContainerImage $ContainerImage

  $targetAppSettings = Get-IpamTargetAppSettingMap `
    -AppSettings $appSettings `
    -IsFunction $IsFunction `
    -IsContainer $IsContainer `
    -RunFromPackage $runFromPackage `
    -AzureCloud $azureCloud

  # Staging slot: mirror production so a future swap cannot regress the live site. Listing the app's slots
  # tells a missing slot apart from one that couldn't be read, which mustn't be treated as missing.
  $slot = $null
  $slotUnreadable = $false

  try {
    $slotNames = @(Get-AzResource -ResourceGroupName $ResourceGroupName -ResourceType 'Microsoft.Web/sites/slots' -ErrorAction Stop |
      ForEach-Object { $_.Name })

    if ("$AppName/$IPAM_SLOT_NAME" -in $slotNames) {
      $slot = Get-AzWebAppSlot -ResourceGroupName $ResourceGroupName -Name $AppName -Slot $IPAM_SLOT_NAME -ErrorAction Stop
    }
  }
  catch {
    Write-LogFile -Message "Unable to read the staging slot." -Level "WARNING" -ErrorRecord $_
    $slotUnreadable = $true
  }

  # A deployment from before v3.0.0 reaches Cosmos DB with a key, and its managed identity lacks the
  # access a current deployment gives it. Only such a deployment has its identity's access checked.
  $keyVaultUri = Get-AppSettingValue -AppSettings $appSettings -Name 'KEYVAULT_URL'
  $cosmosKeyReference = "@Microsoft.KeyVault(SecretUri=${keyVaultUri}secrets/COSMOS-KEY/)"

  $legacyAccess = @($ExistingApp, $slot) | Where-Object {
    $_ -and (
      ('MANAGED_IDENTITY_ID' -notin @($_.SiteConfig.AppSettings | ForEach-Object { $_.Name })) -or
      ((Get-AppSettingValue -AppSettings $_.SiteConfig.AppSettings -Name 'COSMOS_KEY') -ceq $cosmosKeyReference)
    )
  }

  # -SkipInfraUpdate leaves out infrastructure changes, which giving the managed identity its access is.
  # The slot, which shares the Key Vault, has to be checked too, so its access can't be confirmed while
  # it can't be read.
  $identityContext = $null

  if ($legacyAccess) {
    if ($SkipInfra) {
      $identityContext = [PSCustomObject]@{ Supported = $false; Reason = '-SkipInfraUpdate was given' }
    }
    elseif ($slotUnreadable) {
      $identityContext = [PSCustomObject]@{ Supported = $false; Reason = "the app's slots couldn't be read" }
    }
    else {
      $identityContext = Get-IpamIdentityContext -ExistingApp $ExistingApp -Slot $slot
    }
  }

  # MANAGED_IDENTITY_ID refers to the IDENTITY-ID secret, and an unresolved reference reaches the
  # engine as the reference itself, so it's added only when the secret is being created. Without
  # that access, the Cosmos DB key stays.
  if ($identityContext -and -not $identityContext.Supported) {
    $targetAppSettings.Remove('MANAGED_IDENTITY_ID')
    Write-LogFile -Message "Cosmos DB access remains key-based because $($identityContext.Reason)." -Level "WARNING"
  }

  $retiredCosmosKey = $identityContext.Supported ? $cosmosKeyReference : $null

  $prodDrift = Get-IpamSiteDrift `
    -Site $ExistingApp `
    -TargetSiteConfig $targetSiteConfig `
    -TargetAppSettings $targetAppSettings `
    -RetiredSettings (Get-IpamRetiredSettingMap -AppSettings $appSettings -TargetAppSettings $targetAppSettings -CosmosKeyReference $retiredCosmosKey)

  $slotDrift = $null
  $slotContext = $null

  if ($slot) {
    $slotDrift = Get-IpamSiteDrift `
      -Site $slot `
      -TargetSiteConfig $targetSiteConfig `
      -TargetAppSettings $targetAppSettings `
      -RetiredSettings (Get-IpamRetiredSettingMap -AppSettings $slot.SiteConfig.AppSettings -TargetAppSettings $targetAppSettings -CosmosKeyReference $retiredCosmosKey)
  }
  elseif ($slotUnreadable) {
    $slotContext = [PSCustomObject]@{ Supported = $false; Reason = "the app's slots couldn't be read" }
  }
  # A new slot gets Azure IPAM's managed identity settings, which only work once the identity has its access
  elseif ($identityContext -and -not $identityContext.Supported -and -not $SkipInfra) {
    $slotContext = [PSCustomObject]@{
      Supported = $false
      Reason    = "Azure IPAM's managed identity doesn't have its Key Vault and Cosmos DB access yet"
    }
  }
  elseif (-not $SkipInfra) {
    $slotContext = Get-IpamSlotContext `
      -ExistingApp $ExistingApp `
      -AppName $AppName `
      -ResourceGroupName $ResourceGroupName `
      -IsFunction $IsFunction `
      -IsContainer $IsContainer `
      -TargetLinuxFxVersion $targetSiteConfig['LinuxFxVersion'] `
      -ForceRunFromPackage $ForceRunFromPackage
  }

  # A private ACR application is switched to the standard image only once the update has built it, so the
  # switch is shown with the plan but applied after the build
  $deferredSwitch = $DeferredImage ? [PSCustomObject]@{
    Current = $ExistingApp.SiteConfig.LinuxFxVersion.Split('|', 2)[1]
    Target  = $DeferredImage
  } : $null

  return [PSCustomObject]@{
    ProdDrift        = $prodDrift
    SlotDrift        = $slotDrift
    Slot             = $slot
    SlotContext      = $slotContext
    DeferredImage    = $deferredSwitch
    IdentityContext  = $identityContext
    IsFunction       = $IsFunction
    IsContainer      = $IsContainer
    HasDrift         = (
      $prodDrift.HasDrift -or
      ($slotDrift -and $slotDrift.HasDrift) -or
      ($slotContext -and $slotContext.Supported) -or
      [bool]$deferredSwitch -or
      [bool]$identityContext.Supported
    )
  }
}

function Format-IpamConfigChange {
  <#
    Renders a site-config change as a label and a minimal before/after. For LinuxFxVersion, a container
    shows its whole image reference, and a native application only its Python version, as the rest of
    the string is identical either side.
  #>
  param(
    [Parameter(Mandatory = $true)]
    [string]$Key,
    [Parameter(Mandatory = $true)]
    $Change,
    [Parameter(Mandatory = $true)]
    [bool]$IsContainer
  )

  $current = $Change.Current
  $target = $Change.Target

  switch ($Key) {
    'LinuxFxVersion' {
      $label = $IsContainer ? 'Container Image' : 'Python Version'

      if ($current -match '\|') {
        $current = $current.Split('|', 2)[1]
      }

      if ($target -match '\|') {
        $target = $target.Split('|', 2)[1]
      }
    }
    'AppCommandLine'  { $label = 'Startup Command' }
    'HealthCheckPath' { $label = 'Health Check' }
    default           { $label = $Key }
  }

  if ([string]::IsNullOrWhiteSpace($current)) { $current = '(not set)' }

  return [PSCustomObject]@{
    Label  = $label
    Detail = "$current -> $target"
  }
}

function Show-IpamDriftPlan {
  <#
    Renders the drift plan. Production and the staging slot are presented as one logical unit;
    the slot is only called out separately when it is being created or has diverged.
  #>
  param(
    [Parameter(Mandatory = $true)]
    $Plan
  )

  $write = {
    param([string]$Name, [string]$Detail)
    Write-Host ("  {0,-20}: " -f $Name) -ForegroundColor Cyan -NoNewline
    Write-Host $Detail -ForegroundColor White
  }

  Write-Host "The following changes will bring this deployment in line with a current" -ForegroundColor Gray
  Write-Host "Azure IPAM deployment. Existing values and any settings you have added" -ForegroundColor Gray
  Write-Host "yourself are preserved." -ForegroundColor Gray
  Write-Host

  foreach ($key in $Plan.ProdDrift.ConfigChanges.Keys) {
    $formatted = Format-IpamConfigChange -Key $key -Change $Plan.ProdDrift.ConfigChanges[$key] -IsContainer $Plan.IsContainer
    & $write $formatted.Label $formatted.Detail
  }

  if ($Plan.DeferredImage) {
    & $write 'Container Image' "$($Plan.DeferredImage.Current) -> $($Plan.DeferredImage.Target) (once the new image is built)"
  }

  # Slot-only differences (production is already correct for these)
  if ($Plan.SlotDrift) {
    foreach ($key in $Plan.SlotDrift.ConfigChanges.Keys) {
      if ($Plan.ProdDrift.ConfigChanges.Contains($key)) { continue }

      $formatted = Format-IpamConfigChange -Key $key -Change $Plan.SlotDrift.ConfigChanges[$key] -IsContainer $Plan.IsContainer
      & $write $formatted.Label "$($formatted.Detail) (staging slot)"
    }
  }

  $addedSettings = @($Plan.ProdDrift.AddSettings.Keys)
  if ($Plan.SlotDrift) {
    $addedSettings = @($addedSettings + @($Plan.SlotDrift.AddSettings.Keys) | Select-Object -Unique)
  }

  $identityContext = $Plan.IdentityContext

  if ($identityContext.Supported) {
    if (-not $identityContext.KeyVaultUsesRbac) {
      & $write 'Key Vault Access' "$($identityContext.KeyVaultName): access policies -> Azure RBAC"
    }

    & $write 'Key Vault Secret' 'IDENTITY-ID (managed identity client ID)'
    & $write 'Identity Roles' "Key Vault Secrets User, Cosmos DB Built-in Data Contributor ($($identityContext.IdentityName))"
  }

  if ($addedSettings.Count -gt 0) {
    & $write 'Add Settings' ($addedSettings -join ', ')
  }

  $removedSettings = @($Plan.ProdDrift.RemoveSettings)
  if ($Plan.SlotDrift) {
    $removedSettings = @($removedSettings + @($Plan.SlotDrift.RemoveSettings) | Select-Object -Unique)
  }

  if ($removedSettings.Count -gt 0) {
    & $write 'Remove Settings' ($removedSettings -join ', ')
  }

  if ($Plan.SlotContext -and $Plan.SlotContext.Supported) {
    & $write 'Deployment Slot' "$IPAM_SLOT_NAME (created disabled)"

    if ($Plan.SlotContext.HasVnet) {
      & $write 'vNet Integration' 'mirrored from production'
    }
  }

  Write-Host

  if ($identityContext.Supported -and -not $identityContext.KeyVaultUsesRbac) {
    Write-Host "ℹ️ Access policies stop applying once the Key Vault uses Azure RBAC. Anyone who manages its" -ForegroundColor Cyan
    Write-Host "   secrets needs a Key Vault role, such as Key Vault Secrets Officer." -ForegroundColor Cyan
    Write-Host
  }

  Write-IpamIdentityNotice -IdentityContext $identityContext
  Write-IpamSlotNotice -SlotContext $Plan.SlotContext
}

function Write-IpamIdentityNotice {
  <#
    Explains why the Cosmos DB key stays when the managed identity isn't being given its access.
  #>
  param(
    [Parameter(Mandatory = $false)]
    $IdentityContext
  )

  if ($IdentityContext -and -not $IdentityContext.Supported) {
    Write-Host "ℹ️ Cosmos DB access remains key-based because $($IdentityContext.Reason)." -ForegroundColor Cyan
    Write-Host
  }
}

function Write-IpamSlotNotice {
  <#
    Explains why the staging slot isn't being created.
  #>
  param(
    [Parameter(Mandatory = $false)]
    $SlotContext
  )

  if ($SlotContext -and -not $SlotContext.Supported) {
    Write-Host "ℹ️ The staging slot cannot be created because $($SlotContext.Reason)." -ForegroundColor Cyan
    Write-Host
  }
}

function Invoke-IpamDriftRemediation {
  <#
    Applies the plan. Production converges first so a newly created slot inherits corrected
    values rather than the stale ones it would otherwise mirror.
  #>
  param(
    [Parameter(Mandatory = $true)]
    $Plan,
    [Parameter(Mandatory = $true)]
    $ExistingApp,
    [Parameter(Mandatory = $true)]
    [string]$AppName,
    [Parameter(Mandatory = $true)]
    [string]$ResourceGroupName
  )

  # The app settings that retire the Cosmos DB key rely on this access, so it comes first, and nothing
  # else changes if it fails
  if ($Plan.IdentityContext.Supported) {
    if (-not (Grant-IpamIdentityAccess -IdentityContext $Plan.IdentityContext -Location $ExistingApp.Location)) {
      return $false
    }
  }

  if ($Plan.ProdDrift.HasDrift) {
    Write-Host "🔧 Updating application configuration..." -ForegroundColor Cyan -NoNewline

    Invoke-IpamSiteConvergence `
      -Site $ExistingApp `
      -Drift $Plan.ProdDrift `
      -AppName $AppName `
      -ResourceGroupName $ResourceGroupName

    Write-Host " ✅ Done" -ForegroundColor Green

    # Give the site a moment to settle after a runtime stack or app setting change
    Start-Sleep -Seconds 10
  }

  if ($Plan.SlotDrift -and $Plan.SlotDrift.HasDrift) {
    Write-Host "🔧 Updating staging slot configuration..." -ForegroundColor Cyan -NoNewline

    Invoke-IpamSiteConvergence `
      -Site $Plan.Slot `
      -Drift $Plan.SlotDrift `
      -AppName $AppName `
      -ResourceGroupName $ResourceGroupName `
      -Slot $IPAM_SLOT_NAME

    Write-Host " ✅ Done" -ForegroundColor Green
  }

  if ($Plan.SlotContext -and $Plan.SlotContext.Supported) {
    New-IpamStagingSlot -SlotContext $Plan.SlotContext
  }

  return $true
}

Start-Transcript -Path $transcriptLog | Out-Null

Write-LogFile -Message "=== Azure IPAM Update Script Started ===" -Level "INFO"

try {
  if ($DEBUG_MODE) {
    Write-Host "🐛 Debug mode enabled — verbose Azure logs will be written to:" -ForegroundColor Gray
    Write-Host "   $debugLog" -ForegroundColor Gray
    Write-Host
  }

  Write-Section -Title "Verifying Azure IPAM Application"

  $appType = ""
  $isFunction = $false
  $privateAcr = $false
  $acrName = ""

  Write-Host "🔍 Verifying application exists..." -ForegroundColor Cyan -NoNewline
  $existingApp = Get-AzWebApp -ResourceGroupName $ResourceGroupName -Name $AppName -ErrorAction SilentlyContinue

  if($null -eq $existingApp) {
    Write-Host " ❌ Not found" -ForegroundColor Red
    Write-Host "  ❌ Application not found in current subscription!" -ForegroundColor Red
    Write-Host
    exit 1
  } else {
    $appKind = $existingApp.Kind
    $appType = $($appKind.Split(",") -contains 'functionapp') ? 'Function' : 'App'
    $isFunction = $appType -eq 'Function' ? $true : $false
  }

  $isContainer = $appKind.Split(",") -contains 'container'

  if ($isContainer) {
    $appType += "Container"
  }

  Write-Host " ✅ Found" -ForegroundColor Green

  # A stopped app still supports every control-plane operation, but its /api/status endpoint is
  # unreachable, so the running version and container distro cannot be probed.
  $isStopped = $existingApp.State -ne 'Running'

  Write-Host "🔍 Detected application state: " -ForegroundColor Cyan -NoNewline
  Write-Host $existingApp.State -ForegroundColor ($isStopped ? 'Yellow' : 'White')

  Write-Host "🔍 Detected deployment type: " -ForegroundColor Cyan -NoNewline
  Write-Host $appType -ForegroundColor White

  if($isContainer -and $existingApp.SiteConfig.LinuxFxVersion.StartsWith("COMPOSE|")) {
    Write-Section -Title "Manual Migration Required"
    Write-Host "This deployment uses the legacy Docker Compose configuration, which is no longer" -ForegroundColor Yellow
    Write-Host "supported and cannot be updated automatically." -ForegroundColor Yellow
    Write-Host
    Write-Host "To migrate to the current single-container deployment, follow the migration guide:" -ForegroundColor Yellow
    Write-Host "  https://azure.github.io/ipam/#/migration/README" -ForegroundColor Cyan
    Write-Host
    exit 1
  }

  $appNoun = $isFunction ? 'Function App' : 'App Service'
  $image = $isContainer ? (Get-IpamImageReference -LinuxFxVersion $existingApp.SiteConfig.LinuxFxVersion) : $null
  $standardImage = $isContainer ? (Get-IpamStandardImage -Image $image -IsFunction $isFunction) : $null
  $privateAcr = $isContainer -and -not $image.IsPublic

  # A ZIP file holds code for a native deployment. A container runs an image instead, and updating that
  # image isn't what was asked for, so even -Force doesn't go ahead.
  if ($isContainer -and $ZipFilePath) {
    Write-IpamUpdateStopped -Reason ([PSCustomObject]@{
      Problem = "The $appNoun runs a container image, so the ZIP file given with -ZipFilePath can't be deployed to it"
      Advice  = "run the update again without -ZipFilePath to update its image"
    })

    # The update wasn't applied, so automation must not read it as a success
    exit 1
  }

  # An image outside Azure IPAM's repositories may be the customer's own build, so even -Force doesn't
  # replace it. They decide whether it should run Azure IPAM's image.
  if ($isContainer -and -not $standardImage) {
    $expectedRegistry = ($image.Registry -and -not $image.IsPublic) ? $image.Registry : $IPAM_PUBLIC_ACR[0]
    $expectedImage = "${expectedRegistry}/$($isFunction ? 'ipamfunc' : 'ipam'):latest"

    Write-Section -Title "Azure IPAM Update Stopped"
    Write-Host "⚠️ The $appNoun runs the image $($image.Name), which isn't an Azure IPAM image this update can maintain" -ForegroundColor Yellow
    Write-Host "ℹ️ Nothing was changed; if it should run Azure IPAM, point it at $expectedImage and run the update again" -ForegroundColor Cyan
    Write-Host "   Guidance: " -ForegroundColor Cyan -NoNewline
    Write-Host "https://azure.github.io/ipam/#/update/README?id=container-images" -ForegroundColor Cyan
    Write-Host
    Write-LogFile -Message "Update stopped before any change: image '$($image.Name)' isn't an Azure IPAM image this update can maintain; expected '$expectedImage'." -Level "WARNING"

    # The update wasn't applied, so automation must not read it as a success
    exit 1
  }

  # Parameters for another kind of deployment do no harm here, so they're reported and the update goes on
  $releaseParams = @(@('GitHubUserName', 'GitHubRepoName', 'ZipFileName', 'AssetFolder') | Where-Object { $PSBoundParameters.ContainsKey($_) })

  $ignoredParams = @(
    if ($isContainer -and $releaseParams) {
      [PSCustomObject]@{ Names = $releaseParams; AppliesTo = 'native (ZIP Deploy) deployments' }
    }

    if ($PSBoundParameters.ContainsKey('ContainerType') -and -not ($privateAcr -and -not $isFunction)) {
      [PSCustomObject]@{ Names = @('ContainerType'); AppliesTo = 'App Service containers on a private registry' }
    }
  )

  foreach ($ignored in $ignoredParams) {
    $names = ($ignored.Names | ForEach-Object { "-$_" }) -join ', '
    $single = $ignored.Names.Count -eq 1

    Write-Host "ℹ️ $names only $($single ? 'applies' : 'apply') to $($ignored.AppliesTo), so $($single ? "it's" : "they're") ignored" -ForegroundColor Cyan
    Write-LogFile -Message "Ignored $names, which only $($single ? 'applies' : 'apply') to $($ignored.AppliesTo)." -Level "WARNING"
  }

  if ($isStopped) {
    Write-Host
    Write-Host "The application is stopped. It stays stopped once the update completes, and the" -ForegroundColor Yellow
    Write-Host "update takes effect when it's next started." -ForegroundColor Yellow
    Write-LogFile -Message "Application state is '$($existingApp.State)'; the status API won't be read." -Level "WARNING"
  }

  # A native deployment's release is found before anything changes, and a release whose assets aren't
  # uploaded yet stops the update unchanged. Its archive is downloaded once the versions are compared.
  $archiveSupplied = [bool]$ZipFilePath
  $latestRelease = $null

  if (-not $isContainer -and -not $archiveSupplied) {
    Write-Section -Title "Fetching the Latest Release"

    $latestRelease = Get-LatestRelease -GitHubUserName $GitHubUserName -GitHubRepoName $GitHubRepoName -ZipFileName $ZipFileName
  }

  # A private ACR deployment builds this checkout's version, and labels the image with its database schema
  if ($privateAcr) {
    $engineVersionFile = Join-Path -Path $ROOT_DIR -ChildPath 'engine' -AdditionalChildPath 'app', 'version.json'
    $engineVersion = Get-Content -Path $engineVersionFile | ConvertFrom-Json
    $ipamVersion = $engineVersion.app
    $ipamSchema = $engineVersion.schema
  }

  # Versions are compared once, before anything changes, as a configuration change can restart the
  # application, which pulls its image. The version it runs comes from its status API, read once, or
  # for a stopped container, from the image it runs when started. A stopped native application's
  # version can't be read, nor can that of one that doesn't respond. -Force skips the comparison, but
  # the status API also supplies the database schema a release must support, which -Force doesn't skip,
  # and the container distro for a private ACR build.
  $status = $null
  $currentVersion = $null
  $targetVersion = $null
  $targetSchema = $null
  $targetName = $null
  $decision = $null
  $imageSwitch = $null

  if (-not $isStopped) {
    Write-Host "🔍 Reading the application status..." -ForegroundColor Cyan -NoNewline
    $status = Get-IpamStatus -ExistingApp $existingApp

    if ($status) {
      Write-Host ($status.version ? " ✅ Running v$($status.version -replace '^v', '')" : " ✅ Responding") -ForegroundColor Green
      $currentVersion = $status.version
    }
    else {
      Write-Host " ⚠️ No response" -ForegroundColor Yellow
    }
  }

  # Not known for an application that's stopped or not responding, or that runs a release from before v4.0.0
  $requiredSchema = $status.requiredSchema

  if (-not $Force -and $isStopped -and $isContainer) {
    $currentVersion = (Get-RegistryImageInfo -Registry $image.Registry -Repository $image.Repository -Tag $image.Reference -UseAzureCredential:$privateAcr).Version
  }

  # What the update would deploy. A native deployment's schema is read once its archive is in hand.
  if (-not $isContainer) {
    $targetVersion = $archiveSupplied ? (Get-IpamZipVersionInfo -ZipFilePath $ZipFilePath).app : $latestRelease.Tag
    $targetName = $archiveSupplied ? 'the ZIP archive' : 'the latest release'
  }
  elseif ($privateAcr) {
    $targetVersion = $ipamVersion
    $targetSchema = ConvertTo-IpamSchema -Value $ipamSchema
    $targetName = 'this repository'
  }
  elseif (-not $Force -or $null -ne $requiredSchema) {
    $imageSwitch = Get-IpamImageSwitch -Image $image -Target $standardImage -CurrentVersion $currentVersion -RequiredSchema $requiredSchema -Force:$Force

    # A stopped application pulls its image when it's started, so there's no restart to compare for
    if (-not $isStopped) {
      $imageInfo = Get-RegistryImageInfo -Registry $image.Registry -Repository $image.Repository -Tag $image.Reference
      $targetVersion = $imageInfo.Version
      $targetSchema = $imageInfo.Schema
      $targetName = "the image $($image.Name)"
    }
  }

  if (-not $Force) {
    if ($targetName) {
      $decision = Get-IpamUpdateDecision -Current $currentVersion -Target $targetVersion -TargetIsImage:($isContainer -and -not $privateAcr)
    }

    $currentLabel = "v$($currentVersion -replace '^v', '')"
    $targetLabel = "v$($targetVersion -replace '^v', '')"
    $runsLabel = ($isStopped -and $isContainer) ? 'the version the application runs when started' : 'the running version'

    $currentSemVer = $null
    $currentKnown = [System.Management.Automation.SemanticVersion]::TryParse(("$currentVersion" -replace '^v', ''), [ref]$currentSemVer)

    # An unknown version is explained when the update stops, and an image switch that goes ahead moves the
    # application to another image
    if ($decision -and $currentKnown -and $imageSwitch.State -ne 'Allowed') {
      Write-Host "🔍 Comparing $runsLabel with $targetName..." -ForegroundColor Cyan -NoNewline

      switch ($decision) {
        'Equal'      { Write-Host " ✅ Up to date ($targetLabel)" -ForegroundColor Green }
        'Newer'      { Write-Host " ⚠️ Update available ($currentLabel -> $targetLabel)" -ForegroundColor Yellow }
        'Older'      { Write-Host " ⚠️ Older ($currentLabel -> $targetLabel)" -ForegroundColor Yellow }
        'Unknown'    { Write-Host " ℹ️ No version label; treated as an update" -ForegroundColor Cyan }
        'Unverified' { Write-Host " ⚠️ Unable to compare" -ForegroundColor Yellow }
      }
    }
  }

  # Why the versions stop the update, if they do: an older target would roll the application back, and
  # without both versions that can't be ruled out
  $versionStop = $null

  if (-not $Force) {
    $forceAction = ($imageSwitch.State -eq 'Unverified') ? 'switch the image anyway' : 'update anyway'

    $unknownCurrent = if ($isStopped -and $isContainer) {
      [PSCustomObject]@{
        Problem = "The application is stopped, and the image it runs when started ($($image.Name)) has no readable version"
        Advice  = "start the application and run the update again, or re-run with -Force to $forceAction"
      }
    }
    elseif ($isStopped) {
      [PSCustomObject]@{
        Problem = "The application is stopped, so the version it runs can't be determined"
        Advice  = "start the application and run the update again, or re-run with -Force to $forceAction"
      }
    }
    elseif ($status) {
      [PSCustomObject]@{
        Problem = "The application reports a version that can't be compared ('$($status.version)')"
        Advice  = "re-run with -Force to $forceAction"
      }
    }
    else {
      [PSCustomObject]@{
        Problem = "The application isn't responding, so the version it runs can't be determined"
        Advice  = "check that the application is responding and run the update again, or re-run with -Force to $forceAction"
      }
    }

    if ($imageSwitch.State -eq 'Unverified') {
      $versionStop = [PSCustomObject]@{
        Problem = "This update switches the container image from $($imageSwitch.Image) to $($imageSwitch.TargetImage). $($unknownCurrent.Problem)"
        Advice  = $unknownCurrent.Advice
      }
    }
    elseif ($decision -eq 'Older') {
      $versionStop = [PSCustomObject]@{
        Problem = "$($targetName.Substring(0, 1).ToUpper())$($targetName.Substring(1)) ($targetLabel) is older than $runsLabel ($currentLabel)"
        Advice  = "re-run with -Force to apply the older version anyway"
      }
    }
    elseif ($decision -eq 'Unverified') {
      $versionStop = $currentKnown ? [PSCustomObject]@{
        Problem = "The version of $targetName could not be read, so it can't be compared with $runsLabel ($currentLabel)"
        Advice  = "run the update again later, or re-run with -Force to update anyway"
      } : $unknownCurrent
    }
  }

  # The release's archive is deployed, and the configuration check takes the Python runtime from it, so
  # nothing changes until a verified copy is in hand. An update that stops on the versions only shows the
  # plan, so it reads the release's Python version instead, and downloads the archive only if that fails.
  $releaseInfo = $null
  $releasePythonVersion = $null

  if ($latestRelease) {
    if ($versionStop) {
      $releaseInfo = Get-ReleaseVersionInfo -GitHubUserName $GitHubUserName -GitHubRepoName $GitHubRepoName -Tag $latestRelease.Tag
      $releasePythonVersion = $releaseInfo.python

      if ($releasePythonVersion -notmatch '^\d+\.\d+$') {
        $releasePythonVersion = $null
      }
    }

    if (-not $releasePythonVersion) {
      if ($AssetFolder) {
        $releaseFolder = $AssetFolder
      }
      else {
        # Kept between runs, so running the update again doesn't download the same release again.
        # Copies kept for other releases are removed, while a folder given with -AssetFolder is left alone.
        $cacheRoot = Join-Path -Path ([System.IO.Path]::GetTempPath()) -ChildPath 'azure-ipam-update'
        $tagFolder = $latestRelease.Tag.Split([System.IO.Path]::GetInvalidFileNameChars()) -join '_'
        $releaseFolder = New-Item -ItemType Directory -Path (Join-Path -Path $cacheRoot -ChildPath $tagFolder) -Force

        Get-ChildItem -LiteralPath $cacheRoot -Directory |
          Where-Object { $_.FullName -ne $releaseFolder.FullName } |
          Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
      }

      $cachedZip = Join-Path -Path $releaseFolder.FullName -ChildPath $latestRelease.Asset.name

      if ((Test-Path -LiteralPath $cachedZip) -and (Test-ZipFile -Path $cachedZip -Asset $latestRelease.Asset)) {
        Write-Host "🔍 Using the $($latestRelease.Tag) ZIP archive downloaded earlier: " -ForegroundColor Cyan -NoNewline
        Write-Host $cachedZip -ForegroundColor White

        $script:ZipFilePath = Get-Item -LiteralPath $cachedZip
      }
      else {
        $script:ZipFilePath = Get-ZipFile -Release $latestRelease -AssetFolder $releaseFolder
      }
    }
  }

  # A release that can't read the database can't run, so this stops the update even with -Force, and takes
  # the place of a version stop that suggests it. It covers a restart too, which pulls the application's
  # current image again, unless the update switches that image to one that can read the database.
  if (-not $isContainer -and $null -ne $requiredSchema) {
    $deployedInfo = $ZipFilePath ? (Get-IpamZipVersionInfo -ZipFilePath $ZipFilePath) : $releaseInfo
    $targetSchema = $deployedInfo ? (ConvertTo-IpamSchema -Value $deployedInfo.schema) : $null
  }

  if (Test-IpamSchemaTooOld -Required $requiredSchema -Target $targetSchema) {
    $targetDetail = $targetVersion ? " (v$($targetVersion -replace '^v', ''))" : ''

    $versionStop = [PSCustomObject]@{
      Problem = "$($targetName.Substring(0, 1).ToUpper())$($targetName.Substring(1))$targetDetail can't read this deployment's database, which a newer release has updated"
      Advice  = if ($imageSwitch.State -eq 'Allowed') {
        "run the update again and approve the configuration changes to switch to $($imageSwitch.TargetImage)"
      }
      elseif ($archiveSupplied) {
        "run the update again with the ZIP file from a newer release"
      }
      elseif ($privateAcr) {
        "update your copy of the repository to a newer release, then run the update again"
      }
      else {
        "run the update again once a newer release is published"
      }
    }

    Write-LogFile -Message "The database requires schema $requiredSchema or later, and $targetName supports schema $targetSchema." -Level "WARNING"
  }

  # Configuration drift: compare the deployment against what a fresh deployment would produce
  # today, present the plan, then converge on approval. Production converges before the slot so
  # a newly created slot inherits corrected values instead of mirroring stale ones.
  Write-Section -Title "Checking for Configuration Drift"

  # The configuration changes switch a container on a public registry to the standard image, which
  # restarts it on that image. The switch is held back when that image can't read the database, or is older
  # than the version the application runs, and the rest of the update is applied. A private ACR application is switched once
  # the update has built the image, so the switch comes after the build rather than with the other changes.
  $keepImage = $imageSwitch.State -in 'Incompatible', 'Older'

  if ($imageSwitch.State -eq 'Incompatible') {
    $switchDetail = $imageSwitch.TargetVersion ? " (v$($imageSwitch.TargetVersion -replace '^v', ''))" : ''

    Write-Host "ℹ️ The container image remains $($imageSwitch.Image): $($imageSwitch.TargetImage)$switchDetail can't read this deployment's database, which a newer release has updated" -ForegroundColor Cyan
    Write-Host "ℹ️ Run the update again once a newer release is published" -ForegroundColor Cyan
    Write-Host
    Write-LogFile -Message "Image switch from $($imageSwitch.Image) to $($imageSwitch.TargetImage) held back: the image doesn't support schema $requiredSchema, which the database requires." -Level "WARNING"
  }
  elseif ($keepImage) {
    $switchLabel = $imageSwitch.TargetVersion ? "v$($imageSwitch.TargetVersion -replace '^v', '')" : 'from before v4.0.0'

    Write-Host "ℹ️ The container image remains $($imageSwitch.Image): $($imageSwitch.TargetImage) is $switchLabel, older than $runsLabel ($currentLabel)" -ForegroundColor Cyan
    Write-Host "ℹ️ Run the update again once a release at least as new is published, or re-run with -Force to switch the image anyway" -ForegroundColor Cyan
    Write-Host
    Write-LogFile -Message "Image switch from $($imageSwitch.Image) to $($imageSwitch.TargetImage) held back: image version '$($imageSwitch.TargetVersion)' is older than version '$currentVersion'." -Level "WARNING"
  }

  $containerImage = $null
  $deferredImage = $null

  if ($isContainer -and $standardImage.Name -ne $image.Name) {
    if ($privateAcr) {
      $deferredImage = $standardImage
    }
    elseif (-not $keepImage) {
      $containerImage = $standardImage.Name
    }
  }

  $driftPlan = Get-IpamDriftPlan `
    -ExistingApp $existingApp `
    -AppName $AppName `
    -ResourceGroupName $ResourceGroupName `
    -IsFunction $isFunction `
    -IsContainer $isContainer `
    -ZipFilePath $ZipFilePath `
    -DeployedPythonVersion $releasePythonVersion `
    -ForceRunFromPackage $RunFromPackage `
    -SkipInfra:$SkipInfraUpdate `
    -ContainerImage $containerImage `
    -DeferredImage $deferredImage.Name

  $imageRepointed = $false
  $runFromPackageChanged = $false
  $pythonRuntimeChanged = $false

  if (-not $driftPlan.HasDrift) {
    Write-Host "✅ Configuration is up to date, no changes required" -ForegroundColor Green
    Write-IpamIdentityNotice -IdentityContext $driftPlan.IdentityContext
    Write-IpamSlotNotice -SlotContext $driftPlan.SlotContext
  }
  else {
    Show-IpamDriftPlan -Plan $driftPlan
  }

  # The plan is shown first, so it can be reviewed before running the update again with -Force. An
  # image switch that goes ahead moves the application off the image its versions were compared with,
  # so only a declined switch is stopped by them, once it's declined.
  if ($versionStop -and $imageSwitch.State -ne 'Allowed') {
    Write-IpamUpdateStopped -Reason $versionStop

    # The update wasn't applied, so automation must not read it as a success
    exit 1
  }

  # A private ACR image build needs the registry in the application's resource group, the Azure CLI
  # and the container distro. All are checked before anything changes. With matching versions there's
  # no build, so none of them is needed, unless the application is switched to the standard image,
  # which the build provides.
  $buildImage = $privateAcr -and ($Force -or $decision -ne 'Equal' -or $deferredImage)

  if ($buildImage) {
    # A registry's address can have a hash after its name (contoso-<hash>.azurecr.io). Names can't contain
    # a '-', so the name is what comes before it. A regional address adds .<region>.geo to the registry's own.
    $acrName = $image.Registry.Split('.')[0].Split('-')[0]
    $acrLoginServer = $image.Registry -replace '^([^.]+)\.[^.]+\.geo\.', '$1.'

    Write-Host "🔍 Private ACR detected: " -ForegroundColor Cyan -NoNewline
    Write-Host "$acrName" -ForegroundColor White

    Write-Host "🔍 Looking for the ACR in Resource Group '$ResourceGroupName'..." -ForegroundColor Cyan -NoNewline
    $acrDetails = Get-AzContainerRegistry `
      -Name $acrName `
      -ResourceGroupName $ResourceGroupName `
      -ErrorVariable acrErr `
      -ErrorAction SilentlyContinue

    # A registry with the same name but another address isn't the one the application uses
    if ($acrErr -or $acrDetails.LoginServer -ne $acrLoginServer) {
      Write-LogFile -Message ($acrErr ? "ACR lookup error: $acrErr" : "ACR '$acrName' has the address '$($acrDetails.LoginServer)', not '$acrLoginServer'") -Level "ERROR"

      Write-Host " ⚠️ Not found" -ForegroundColor Yellow

      Write-Section -Title "Manual Image Update Required"
      Write-Host "The container registry is not located in the $appNoun's resource group, so this" -ForegroundColor Yellow
      Write-Host "image cannot be updated automatically. Nothing was changed." -ForegroundColor Yellow
      Write-Host
      Write-Host "  Container Registry: " -ForegroundColor Cyan -NoNewline
      Write-Host $image.Registry -ForegroundColor White
      Write-Host

      Write-Host "To perform this update manually, build and push a new image to the registry," -ForegroundColor Yellow
      Write-Host "then restart the $appNoun to load it. For build instructions, see:" -ForegroundColor Yellow
      Write-Host "  https://azure.github.io/ipam/#/update/README?id=container-build-failures" -ForegroundColor Cyan
      Write-Host
      exit 1
    }

    $acrName = $acrDetails.Name
    Write-Host " ✅ Found" -ForegroundColor Green

    # Verify Minimum Azure CLI Version
    Write-Host "🔍 Verifying minimum Azure CLI version..." -ForegroundColor Cyan -NoNewline
    $azureCliVer = [System.Version](az version | ConvertFrom-Json).'azure-cli'

    if($azureCliVer -lt $MIN_AZ_CLI_VER) {
      Write-Host " ❌ Outdated" -ForegroundColor Red
      Write-Host "  ❌ Azure CLI must be version $MIN_AZ_CLI_VER or greater! Nothing was changed." -ForegroundColor Red
      exit 1
    }
    Write-Host " ✅ OK ($azureCliVer)" -ForegroundColor Green

    # Verify Azure PowerShell and Azure CLI Contexts Match
    Write-Host "🔍 Verifying Azure PowerShell and Azure CLI contexts match..." -ForegroundColor Cyan -NoNewline
    $azureCliContext = $(az account show | ConvertFrom-Json) 2>$null

    if(-not $azureCliContext) {
      Write-Host " ❌ Not logged in" -ForegroundColor Red
      Write-Host "  ❌ Azure CLI not logged in or no subscription has been selected! Nothing was changed." -ForegroundColor Red
      exit 1
    }

    $azureCliSub = $azureCliContext.id
    $azurePowerShellSub = (Get-AzContext).Subscription.Id

    if($azurePowerShellSub -ne $azureCliSub) {
      Write-Host " ❌ Mismatch" -ForegroundColor Red
      Write-Host "  ❌ Azure PowerShell and Azure CLI must be set to the same context! Nothing was changed." -ForegroundColor Red
      exit 1
    }
    Write-Host " ✅ Match" -ForegroundColor Green

    # The distro selects the Dockerfile. An explicit -ContainerType wins, and otherwise it comes from the
    # status read above, which a stopped application can't answer.
    if (-not $isFunction) {
      # The application can be any earlier release, and those before v4.0.0 only report image_id
      $probedImage = $status.container.imageId ?? $status.container.image_id
      $effectiveContainerType = Resolve-ContainerType -Override $ContainerType -ProbedImage $probedImage

      if (-not $effectiveContainerType) {
        $distroReason = $isStopped ? 'the application is stopped' : ($status ? "the application status doesn't report it" : "the application isn't responding")

        Write-Section -Title "Azure IPAM Update Stopped"
        Write-Host "The container distro cannot be detected because $distroReason, so the" -ForegroundColor Yellow
        Write-Host "correct Dockerfile cannot be selected for the image build. Nothing was changed." -ForegroundColor Yellow
        Write-Host
        Write-Host "Re-run the update once the application is running, or specify the distro:" -ForegroundColor Yellow
        Write-Host "  -ContainerType Debian" -ForegroundColor Cyan -NoNewline
        Write-Host "  (default)" -ForegroundColor Gray
        Write-Host "  -ContainerType RHEL" -ForegroundColor Cyan
        Write-Host

        Write-LogFile -Message "Container distro could not be resolved and no -ContainerType override was supplied." -Level "ERROR"

        exit 1
      }

      Write-Host "🔍 Container distro: " -ForegroundColor Cyan -NoNewline
      Write-Host $effectiveContainerType -ForegroundColor White
    }
  }

  if ($driftPlan.HasDrift) {
    $applyDrift = $Force ? $true : (Get-UserConfirmation -PromptText "Apply these changes now?")

    if ($applyDrift) {
      $imageRepointed = $isContainer -and $driftPlan.ProdDrift.ConfigChanges.Contains('LinuxFxVersion')

      $runFromPackageChanged = $driftPlan.ProdDrift.AddSettings.Contains('WEBSITE_RUN_FROM_PACKAGE') -or
                               ($driftPlan.ProdDrift.RemoveSettings -contains 'WEBSITE_RUN_FROM_PACKAGE')

      $pythonRuntimeChanged = -not $isContainer -and $driftPlan.ProdDrift.ConfigChanges.Contains('LinuxFxVersion')

      $remediated = Invoke-IpamDriftRemediation `
        -Plan $driftPlan `
        -ExistingApp $existingApp `
        -AppName $AppName `
        -ResourceGroupName $ResourceGroupName

      # The failure was reported, and the application wasn't changed, so automation must not read it as a success
      if (-not $remediated) {
        exit 1
      }

      # Re-read the site so the update phase operates on the converged configuration
      $existingApp = Get-AzWebApp -ResourceGroupName $ResourceGroupName -Name $AppName
    }
    else {
      Write-Host "ℹ️ Configuration changes skipped by user" -ForegroundColor Cyan

      # Without the image switch, a restart would only pull a pinned image again, and a private ACR build
      # would push an image the application doesn't run, so the update would change nothing
      $declinedStop = if ($deferredImage) {
        [PSCustomObject]@{
          Problem = "The update builds $($deferredImage.Name), but the $appNoun runs $($image.Name), so it can't take the update without switching"
          Advice  = "run the update again and approve the configuration changes to switch it"
        }
      }
      elseif ($containerImage -and $image.Pinned) {
        [PSCustomObject]@{
          Problem = "The $appNoun runs the pinned image $($image.Name), which a restart only pulls again, so it can't take the update without switching to $containerImage"
          Advice  = "run the update again and approve the configuration changes to switch it"
        }
      }

      if ($declinedStop) {
        Write-IpamUpdateStopped -Reason $declinedStop

        # The update wasn't applied, so automation must not read it as a success
        exit 1
      }
    }
  }

  if ($isContainer -and -not $privateAcr) {
    # Switching the image recycles the application, which pulls the new image, so there's no image work left
    if ($imageRepointed) {
      Write-Section -Title "Azure IPAM Update Complete"

      if ($isStopped) {
        Write-Host "✅ Azure IPAM container image updated; start the $appNoun to pull the latest image" -ForegroundColor Green
      }
      else {
        Write-Host "✅ Azure IPAM container image updated; the $appNoun is restarting to pull the latest image" -ForegroundColor Green
        Write-Host "ℹ️ Please allow a few minutes for the container to restart and load the updated image" -ForegroundColor Cyan
      }

      Write-Host
      exit
    }

    # A stopped application pulls its image when it's started, so restarting it accomplishes nothing
    if ($isStopped) {
      Write-Section -Title "Azure IPAM Update Complete"
      Write-Host "ℹ️ The application is stopped, so no restart was performed" -ForegroundColor Cyan
      Write-Host "ℹ️ Start the $appNoun to pull the latest image from $($image.Registry)" -ForegroundColor Cyan
      Write-Host
      exit
    }

    Write-Section -Title "Updating Container Deployment"

    # A declined image switch leaves the application on the image its versions were compared with, so
    # they can still stop the update. The switch was declined with the rest of the configuration
    # changes, so nothing was changed.
    if ($versionStop) {
      Write-IpamUpdateStopped -Reason $versionStop

      # The update wasn't applied, so automation must not read it as a success
      exit 1
    }

    if (-not $Force -and $decision -eq 'Equal') {
      Write-Section -Title "Azure IPAM Update Complete"
      Write-Host "✅ Azure IPAM is already up to date ($targetLabel)" -ForegroundColor Green
      Write-Host "ℹ️ Re-run with -Force to restart it anyway" -ForegroundColor Cyan
      Write-Host
      exit
    }

    Write-Host "ℹ️ Restarting to pull the latest image from " -ForegroundColor Cyan -NoNewline
    Write-Host $image.Registry -ForegroundColor White
    Restart-IpamApp -AppName $AppName -ResourceGroupName $ResourceGroupName

    Write-Section -Title "Azure IPAM Update Complete"
    Write-Host "✅ Azure IPAM solution updated successfully" -ForegroundColor Green
    Write-Host "ℹ️ Please allow a few minutes for the container to restart and load the updated image" -ForegroundColor Cyan
    Write-Host
    exit
  }

  # A private ACR image is built unless the versions already match
  if ($privateAcr -and -not $buildImage) {
    Write-Section -Title "Azure IPAM Update Complete"
    Write-Host "✅ Azure IPAM is already up to date ($targetLabel)" -ForegroundColor Green
    Write-Host "ℹ️ Re-run with -Force to rebuild the image anyway" -ForegroundColor Cyan
    Write-Host
    exit
  }

  $skipZipDeploy = $false

  if (-not $isContainer) {
    Write-Section -Title "Updating Native (ZIP Deploy) Application"

    # Switching run-from-package mode requires a fresh deployment: the site would otherwise be
    # left pointing at a package that does not exist, so never skip it for matching versions.
    # Nor after a Python runtime change, as the deployed packages were built for the old runtime.
    # An older version, or one that can't be compared, has already stopped the update.
    $skipZipDeploy = -not $Force -and $decision -eq 'Equal' -and -not $runFromPackageChanged -and -not $pythonRuntimeChanged
  }

  if ($isContainer) {
    Write-Section -Title "Building Container Image"

    # $ipamVersion, $ipamSchema and $effectiveContainerType were resolved during the private ACR checks above.
    # Images are tagged <version> + latest, mirroring the CI convention.

    $containerMap = @{
      Debian = @{
        Extension = 'deb'
        Port = 8080
        Images = @{
          Build = 'node:22-slim'
          Serve = 'python:3.12-slim-trixie'
        }
      }
      RHEL = @{
        Extension = 'rhel'
        Port = 8080
        Images = @{
          Build = 'registry.access.redhat.com/ubi9/nodejs-22'
          Serve = 'registry.access.redhat.com/ubi9/python-312'
        }
      }
    }

    if($effectiveContainerType) {
      $dockerFile = 'Dockerfile.' + $containerMap[$effectiveContainerType].Extension
      $dockerFilePath = Join-Path -Path $ROOT_DIR -ChildPath $dockerFile
    }

    $dockerFileFunc = Join-Path -Path $ROOT_DIR -ChildPath 'Dockerfile.func'

    if($isFunction) {
      Write-Host "🚀 Building and pushing Function container image..." -ForegroundColor Cyan -NoNewline

      $funcBuildOutput = $(
        az acr build -r $acrName `
        -t ipamfunc:$ipamVersion `
        -t ipamfunc:latest `
        -f $dockerFileFunc $ROOT_DIR `
        --build-arg IPAM_VERSION=$ipamVersion `
        --build-arg IPAM_SCHEMA=$ipamSchema `
        --no-logs
      ) *>&1

      if ($LASTEXITCODE -ne 0) {
        Write-Host " ❌ Failed" -ForegroundColor Red

        $buildId = Get-AcrBuildId -BuildOutput $funcBuildOutput

        if ($buildId) {
          Write-Host "📋 Fetching build logs for ID: $buildId..." -ForegroundColor Cyan -NoNewline

          try {
            $buildLogs = Get-BuildLog `
              -SubscriptionId (Get-AzContext).Subscription.Id `
              -ResourceGroupName $ResourceGroupName `
              -RegistryName $acrName `
              -BuildId $buildId

            Write-Host " ✅ Success" -ForegroundColor Green
            Write-LogFile -Message "Container build logs:`n$($buildLogs | Out-String)" -Level "ERROR"
          }
          catch {
            Write-Host " ❌ Failed" -ForegroundColor Red
            Write-Host "⚠️ Failed to retrieve build logs: $($_.Exception.Message)" -ForegroundColor Yellow
            Write-LogFile -Message "Failed to retrieve build logs: $($_.Exception.Message)" -Level "ERROR" -ErrorRecord $_
          }
        }
        else {
          Write-Host "⚠️ The build failed before it was queued, so it has no build log; the error is in the detail log" -ForegroundColor Yellow
          Write-LogFile -Message "The ACR build failed before it was queued:`n$($funcBuildOutput | Out-String)" -Level "ERROR"
        }

        $script:containerBuildError = $true
      } else {
        Write-Host " ✅ Success" -ForegroundColor Green
      }
    } else {
      Write-Host "🚀 Building and pushing App container image (" -ForegroundColor Cyan -NoNewline
      Write-Host "$effectiveContainerType" -ForegroundColor White -NoNewline
      Write-Host ")..." -ForegroundColor Cyan -NoNewline

      $appBuildOutput = $(
        az acr build -r $acrName `
          -t ipam:$ipamVersion `
          -t ipam:latest `
          -f $dockerFilePath $ROOT_DIR `
          --build-arg PORT=$($containerMap[$effectiveContainerType].Port) `
          --build-arg BUILD_IMAGE=$($containerMap[$effectiveContainerType].Images.Build) `
          --build-arg SERVE_IMAGE=$($containerMap[$effectiveContainerType].Images.Serve) `
          --build-arg IPAM_VERSION=$ipamVersion `
          --build-arg IPAM_SCHEMA=$ipamSchema `
          --no-logs
      ) *>&1

      if ($LASTEXITCODE -ne 0) {
        Write-Host " ❌ Failed" -ForegroundColor Red

        $buildId = Get-AcrBuildId -BuildOutput $appBuildOutput

        if ($buildId) {
          Write-Host "📋 Fetching build logs for ID: $buildId..." -ForegroundColor Cyan -NoNewline

          try {
            $buildLogs = Get-BuildLog `
              -SubscriptionId (Get-AzContext).Subscription.Id `
              -ResourceGroupName $ResourceGroupName `
              -RegistryName $acrName `
              -BuildId $buildId

            Write-Host " ✅ Success" -ForegroundColor Green
            Write-LogFile -Message "Container build logs:`n$($buildLogs | Out-String)" -Level "ERROR"
          }
          catch {
            Write-Host " ❌ Failed" -ForegroundColor Red
            Write-Host "⚠️ Failed to retrieve build logs: $($_.Exception.Message)" -ForegroundColor Yellow
            Write-LogFile -Message "Failed to retrieve build logs: $($_.Exception.Message)" -Level "ERROR" -ErrorRecord $_
          }
        }
        else {
          Write-Host "⚠️ The build failed before it was queued, so it has no build log; the error is in the detail log" -ForegroundColor Yellow
          Write-LogFile -Message "The ACR build failed before it was queued:`n$($appBuildOutput | Out-String)" -Level "ERROR"
        }

        $script:containerBuildError = $true
      } else {
        Write-Host " ✅ Success" -ForegroundColor Green
      }

    }

    # Without a new image there is nothing for a restart to pull, or for the application to switch to.
    # Switching recycles a running application, which pulls the new image, so it replaces the restart.
    if (-not $containerBuildError) {
      if ($deferredImage) {
        Switch-IpamContainerImage -ExistingApp $existingApp -AppName $AppName -ResourceGroupName $ResourceGroupName -Image $deferredImage.Name
      }
      elseif (-not $isStopped) {
        Restart-IpamApp -AppName $AppName -ResourceGroupName $ResourceGroupName
      }
    }

    if(-not $containerBuildError) {
      Write-Section -Title "Azure IPAM Update Complete"
      Write-Host "✅ Azure IPAM solution updated successfully" -ForegroundColor Green

      if ($isStopped) {
        Write-Host "ℹ️ The application is stopped; start it to pull the updated image" -ForegroundColor Cyan
      }
      else {
        Write-Host "ℹ️ Please allow a few minutes for the container to restart and load the updated image" -ForegroundColor Cyan
      }

      Write-Host
    } else {
      Write-Section -Title "Azure IPAM Update Completed With Errors"
      Write-Host "⚠️ Azure IPAM solution deployed with errors, see logs for details!" -ForegroundColor Yellow
      Write-Host "   Run Log:    $transcriptLog" -ForegroundColor Yellow
      Write-Host "   Detail Log: $logFile" -ForegroundColor Yellow
      Write-Host
      exit 1
    }
  } elseif ($skipZipDeploy) {
    Write-Section -Title "Azure IPAM Update Complete"
    Write-Host "✅ Azure IPAM is already up to date ($targetLabel)" -ForegroundColor Green
    Write-Host "ℹ️ Re-run with -Force to redeploy it anyway" -ForegroundColor Cyan
    Write-Host
  } else {
    $script:ZipFilePath = Get-Item -LiteralPath $ZipFilePath

    # The runtime must match the Python version the archive declares: run-from-package archives carry
    # wheels built for that version, and the code itself targets it. The configuration check already
    # targeted the archive's version, so this only stops a deployment whose changes were declined.
    $archivePythonVersion = (Get-IpamZipVersionInfo -ZipFilePath $ZipFilePath).python
    $runtimePythonVersion = if ($existingApp.SiteConfig.LinuxFxVersion -match '^PYTHON\|(\d+\.\d+)$') { $Matches[1] } else { $null }

    if ($archivePythonVersion -match '^\d+\.\d+$' -and $archivePythonVersion -ne $runtimePythonVersion) {
      Write-Section -Title "Python Runtime Mismatch"
      Write-Host "This release requires Python $archivePythonVersion, but the $($isFunction ? 'Function App' : 'App Service') runs" -ForegroundColor Yellow
      Write-Host "'$($existingApp.SiteConfig.LinuxFxVersion)'. No changes were made to the application code." -ForegroundColor Yellow
      Write-Host
      Write-Host "Re-run the update and approve the configuration changes, which include the Python" -ForegroundColor Yellow
      Write-Host "runtime. Add -SkipInfraUpdate to leave out the staging slot." -ForegroundColor Yellow
      Write-Host
      Write-LogFile -Message "Archive targets Python $archivePythonVersion, runtime is '$($existingApp.SiteConfig.LinuxFxVersion)'. Deployment stopped." -Level "ERROR"
      exit 1
    }
    elseif (-not $archivePythonVersion) {
      Write-LogFile -Message "The archive doesn't declare a Python version, so it can't be checked against the runtime." -Level "WARNING"
    }

    Write-Host "🚀 Uploading ZIP Deploy archive..." -ForegroundColor Cyan

    try {
      Publish-ZipFile -AppName $AppName -ResourceGroupName $ResourceGroupName -ZipFilePath $ZipFilePath
    } catch {
      Write-Host "  ⚠️ Standard ZIP Deploy failed, retrying with Kudu API..." -ForegroundColor Yellow
      Publish-ZipFile -AppName $AppName -ResourceGroupName $ResourceGroupName -ZipFilePath $ZipFilePath -UseAPI
    }

    Write-Section -Title "Azure IPAM Update Complete"
    Write-Host "✅ Azure IPAM solution updated successfully" -ForegroundColor Green
    Write-Host "ℹ️ Please allow ~5 minutes for the ZIP Deploy process to complete" -ForegroundColor Cyan
    Write-Host
  }
}
catch {
  Write-LogFile -Message "Update failed: $($_.Exception.Message)" -Level "ERROR" -ErrorRecord $_
  Write-Host
  Write-Host "❌ Unable to update Azure IPAM application, see log for detailed information!" -ForegroundColor Red
  Write-Host "   $($_.Exception.Message)" -ForegroundColor Red
  Write-Host "   Detail Log: $logFile" -ForegroundColor Red

  if ($DEBUG_MODE) {
    Write-Host "   Debug Log: $debugLog" -ForegroundColor Red
  }

  if ($env:CI) {
    Write-Host $_.ToString()
  }

  exit 1
}
finally {
  Write-Host
  Stop-Transcript | Out-Null
}
