###############################################################################################################
##
## Azure IPAM Solution Deployment Script
##
###############################################################################################################

# Set minimum version requirements
#Requires -Version 7.2
#Requires -Modules @{ ModuleName="Az.Accounts"; ModuleVersion="2.16.0"}
#Requires -Modules @{ ModuleName="Az.Resources"; ModuleVersion="6.16.0"}
#Requires -Modules @{ ModuleName="Az.Websites"; ModuleVersion="3.2.0"}
#Requires -Modules @{ ModuleName="Microsoft.Graph.Authentication"; ModuleVersion="2.0.0"}
#Requires -Modules @{ ModuleName="Microsoft.Graph.Identity.SignIns"; ModuleVersion="2.0.0"}

# Intake and set global parameters
[CmdletBinding(DefaultParameterSetName = 'AppContainer')]
param(
  [Parameter(ValueFromPipelineByPropertyName = $true,
    Mandatory = $true,
    ParameterSetName = 'App')]
  [Parameter(ValueFromPipelineByPropertyName = $true,
    Mandatory = $true,
    ParameterSetName = 'AppContainer')]
  [Parameter(ValueFromPipelineByPropertyName = $true,
    Mandatory = $true,
    ParameterSetName = 'Function')]
  [Parameter(ValueFromPipelineByPropertyName = $true,
    Mandatory = $true,
    ParameterSetName = 'FunctionContainer')]
  [string]
  $Location,

  [Parameter(ValueFromPipelineByPropertyName = $true,
    Mandatory = $false,
    ParameterSetName = 'App')]
  [Parameter(ValueFromPipelineByPropertyName = $true,
    Mandatory = $false,
    ParameterSetName = 'AppContainer')]
  [Parameter(ValueFromPipelineByPropertyName = $true,
    Mandatory = $false,
    ParameterSetName = 'Function')]
  [Parameter(ValueFromPipelineByPropertyName = $true,
    Mandatory = $false,
    ParameterSetName = 'FunctionContainer')]
  [Parameter(ValueFromPipelineByPropertyName = $true,
    Mandatory = $false,
    ParameterSetName = 'AppsOnly')]
  [string]
  $UIAppName = 'ipam-ui-app',

  [Parameter(ValueFromPipelineByPropertyName = $true,
    Mandatory = $false,
    ParameterSetName = 'App')]
  [Parameter(ValueFromPipelineByPropertyName = $true,
    Mandatory = $false,
    ParameterSetName = 'AppContainer')]
  [Parameter(ValueFromPipelineByPropertyName = $true,
    Mandatory = $false,
    ParameterSetName = 'Function')]
  [Parameter(ValueFromPipelineByPropertyName = $true,
    Mandatory = $false,
    ParameterSetName = 'FunctionContainer')]
  [Parameter(ValueFromPipelineByPropertyName = $true,
    Mandatory = $false,
    ParameterSetName = 'AppsOnly')]
  [string]
  $EngineAppName = 'ipam-engine-app',

  [Parameter(ValueFromPipelineByPropertyName = $true,
    Mandatory = $false,
    ParameterSetName = 'App')]
  [Parameter(ValueFromPipelineByPropertyName = $true,
    Mandatory = $false,
    ParameterSetName = 'AppContainer')]
  [Parameter(ValueFromPipelineByPropertyName = $true,
    Mandatory = $false,
    ParameterSetName = 'Function')]
  [Parameter(ValueFromPipelineByPropertyName = $true,
    Mandatory = $false,
    ParameterSetName = 'FunctionContainer')]
  [ValidateLength(1, 7)]
  [string]
  $NamePrefix,

  [Parameter(ValueFromPipelineByPropertyName = $true,
    Mandatory = $false,
    ParameterSetName = 'App')]
  [Parameter(ValueFromPipelineByPropertyName = $true,
    Mandatory = $false,
    ParameterSetName = 'AppContainer')]
  [Parameter(ValueFromPipelineByPropertyName = $true,
    Mandatory = $false,
    ParameterSetName = 'Function')]
  [Parameter(ValueFromPipelineByPropertyName = $true,
    Mandatory = $false,
    ParameterSetName = 'FunctionContainer')]
  [hashtable]
  $Tags,

  [Parameter(ValueFromPipelineByPropertyName = $true,
    Mandatory = $true,
    ParameterSetName = 'AppsOnly')]
  [switch]
  $AppsOnly,

  [Parameter(ValueFromPipelineByPropertyName = $true,
    Mandatory = $false,
    ParameterSetName = 'App')]
  [Parameter(ValueFromPipelineByPropertyName = $true,
    Mandatory = $false,
    ParameterSetName = 'AppContainer')]
  [Parameter(ValueFromPipelineByPropertyName = $true,
    Mandatory = $false,
    ParameterSetName = 'Function')]
  [Parameter(ValueFromPipelineByPropertyName = $true,
    Mandatory = $false,
    ParameterSetName = 'FunctionContainer')]
  [Parameter(ValueFromPipelineByPropertyName = $true,
    Mandatory = $false,
    ParameterSetName = 'AppsOnly')]
  [switch]
  $DisableUI,

  [Parameter(ValueFromPipelineByPropertyName = $true,
    Mandatory = $false,
    ParameterSetName = 'App')]
  [Parameter(ValueFromPipelineByPropertyName = $true,
    Mandatory = $false,
    ParameterSetName = 'AppContainer')]
  [Parameter(ValueFromPipelineByPropertyName = $true,
    Mandatory = $false,
    ParameterSetName = 'Function')]
  [Parameter(ValueFromPipelineByPropertyName = $true,
    Mandatory = $false,
    ParameterSetName = 'FunctionContainer')]
  [Parameter(ValueFromPipelineByPropertyName = $true,
    Mandatory = $false,
    ParameterSetName = 'AppsOnly')]
  [ValidatePattern('^([\x21-\x7E]*)(?<!\.)$',
    ErrorMessage = 'Management Group ID can contain alphanumerics, hyphens, underscores, periods, and parentheses. It must start with letter or number and cannot end with period.')]
  [string]
  $MgmtGroupId = $null,

  [Parameter(ValueFromPipelineByPropertyName = $true,
    Mandatory = $true,
    ParameterSetName = 'Function')]
  [Parameter(ValueFromPipelineByPropertyName = $true,
    Mandatory = $true,
    ParameterSetName = 'FunctionContainer')]
  [switch]
  $Function,

  # [Parameter(ValueFromPipelineByPropertyName = $true,
  #   Mandatory = $true,
  #   ParameterSetName = 'AppContainer')]
  # [Parameter(ValueFromPipelineByPropertyName = $true,
  #   Mandatory = $true,
  #   ParameterSetName = 'FunctionContainer')]
  # [switch]
  # $Container,

  [Parameter(ValueFromPipelineByPropertyName = $true,
    Mandatory = $true,
    ParameterSetName = 'App')]
  [Parameter(ValueFromPipelineByPropertyName = $true,
    Mandatory = $true,
    ParameterSetName = 'Function')]
  [switch]
  $Native,

  # Testing aid: forces the ZIP mount shape on clouds that would otherwise build on the server
  [Parameter(ValueFromPipelineByPropertyName = $true,
    Mandatory = $false,
    DontShow = $true,
    ParameterSetName = 'App')]
  [Parameter(ValueFromPipelineByPropertyName = $true,
    Mandatory = $false,
    DontShow = $true,
    ParameterSetName = 'Function')]
  [switch]
  $RunFromPackage,

  [Parameter(ValueFromPipelineByPropertyName = $true,
    Mandatory = $false,
    ParameterSetName = 'AppContainer')]
  [Parameter(ValueFromPipelineByPropertyName = $true,
    Mandatory = $false,
    ParameterSetName = 'FunctionContainer')]
  [switch]
  $PrivateACR,

  [Parameter(ValueFromPipelineByPropertyName = $true,
    Mandatory = $false,
    ParameterSetName = 'AppContainer')]
  [ValidateSet('Debian', 'RHEL')]
  [string]
  $ContainerType = 'Debian',

  [Parameter(ValueFromPipelineByPropertyName = $true,
    Mandatory = $false,
    ParameterSetName = 'App')]
  [Parameter(ValueFromPipelineByPropertyName = $true,
    Mandatory = $false,
    ParameterSetName = 'AppContainer')]
  [Parameter(ValueFromPipelineByPropertyName = $true,
    Mandatory = $false,
    ParameterSetName = 'Function')]
  [Parameter(ValueFromPipelineByPropertyName = $true,
    Mandatory = $false,
    ParameterSetName = 'FunctionContainer')]
  [ValidateScript({
    if (-not ($_ | Test-Path) ) {
      throw [System.ArgumentException]::New("The specified 'ParameterFile' path does not exist.")
    }
    if (-not ($_ | Test-Path -PathType Leaf) ) {
      throw [System.ArgumentException]::New("The 'ParameterFile' argument must be a path to a file, not a folder.")
    }
    if ($_ -notmatch "(\.json)") {
      throw [System.ArgumentException]::New("The file specified in the 'ParameterFile' argument must be of type json.")
    }
    return $true
  })]
  [System.IO.FileInfo]
  $ParameterFile,

  [Parameter(ValueFromPipelineByPropertyName = $true,
    Mandatory = $false,
    ParameterSetName = 'App')]
  [Parameter(ValueFromPipelineByPropertyName = $true,
    Mandatory = $false,
    ParameterSetName = 'Function')]
  [ValidateScript({
    if (-not ($_ | Test-Path) ) {
      throw [System.ArgumentException]::New("The specified 'ZipFilePath' path does not exist.")
    }
    if (-not ($_ | Test-Path -PathType Leaf) ) {
      throw [System.ArgumentException]::New("The 'ZipFilePath' argument must be a path to a file, not a folder.")
    }
    if ($_ -notmatch "(\.zip)") {
      throw [System.ArgumentException]::New("The file specified in the 'ZipFilePath' argument must be of type zip.")
    }
    return $true
  })]
  [System.IO.FileInfo]
  $ZipFilePath
)

dynamicparam {
  $validators = @{
    functionName          = '^(?=^.{2,59}$)([^-][\w-]*[^-])$'
    appServiceName        = '^(?=^.{2,59}$)([^-][\w-]*[^-])$'
    functionPlanName      = '^(?=^.{1,40}$)([\w-]*)$'
    appServicePlanName    = '^(?=^.{1,40}$)([\w-]*)$'
    cosmosAccountName     = '^(?=^.{3,44}$)([^-][a-z0-9-]*[^-])$'
    cosmosContainerName   = '^(?=^.{1,255}$)([^/\\#?]*)$'
    cosmosDatabaseName    = '^(?=^.{1,255}$)([^/\\#?]*)$'
    keyVaultName          = '^(?=^.{3,24}$)(?!.*--)([a-zA-Z][a-zA-Z0-9-]*[a-zA-Z0-9])$'
    workspaceName         = '^(?=^.{4,63}$)([a-zA-Z0-9][a-zA-Z0-9-]*[a-zA-Z0-9])$'
    managedIdentityName   = '^(?=^.{3,128}$)([a-zA-Z0-9][a-zA-Z0-9-_]*)$'
    resourceGroupName     = '^(?=^.{1,90}$)(?!.*\.$)([a-zA-Z0-9-_\.\p{L}\p{N}]*)$'
    storageAccountName    = '^(?=^.{3,24}$)([a-z0-9]*)$'
    containerRegistryName = '^(?=^.{5,50}$)([a-zA-Z0-9]*)$'
  }

  if (-not $PrivateAcr) {
    $validators.Remove('containerRegistryName')
  }

  if (-not $Function) {
    $validators.Remove('functionName')
    $validators.Remove('functionPlanName')
    $validators.Remove('storageAccountName')
  }

  if ($Function) {
    $validators.Remove('appServiceName')
    $validators.Remove('appServicePlanName')
  }

  $attrApp = [System.Management.Automation.ParameterAttribute]::new()
  $attrApp.ParameterSetName = "App"
  $attrApp.Mandatory = $false

  $attrAppContainer = [System.Management.Automation.ParameterAttribute]::new()
  $attrAppContainer.ParameterSetName = "AppContainer"
  $attrAppContainer.Mandatory = $false

  $attrFunction = [System.Management.Automation.ParameterAttribute]::new()
  $attrFunction.ParameterSetName = "Function"
  $attrFunction.Mandatory = $false

  $attrFunctionContainer = [System.Management.Automation.ParameterAttribute]::new()
  $attrFunctionContainer.ParameterSetName = "FunctionContainer"
  $attrFunctionContainer.Mandatory = $false

  $attrValidation = [System.Management.Automation.ValidateScriptAttribute]::new({
    $invalidFields = [System.Collections.ArrayList]@()
    $missingFields = [System.Collections.ArrayList]@()

    foreach ($validator in $validators.GetEnumerator()) {
      if ($_.ContainsKey($validator.Name)) {
        if (-not ($_[$validator.Name] -match $validator.Value)) {
          $invalidFields.Add($validator.Name) | Out-Null
        }
      }
      else {
        $missingFields.Add($validator.Name) | Out-Null
      }
    }

    if ($invalidFields -or $missingFields) {
      $deploymentType = $PrivateAcr ? "'$($PSCmdlet.ParameterSetName) w/ Private ACR'" : $PSCmdlet.ParameterSetName
      Write-Host
      Write-Host "ERROR: Missing or improperly formatted field(s) in 'ResourceNames' parameter for deploment type $deploymentType" -ForegroundColor Red

      foreach ($field in $invalidFields) {
        Write-Host "ERROR: Invalid Field ->" $field -ForegroundColor Red
      }

      foreach ($field in $missingFields) {
        Write-Host "ERROR: Missing Field ->" $field -ForegroundColor Red
      }

      Write-Host "ERROR: Please refer to the 'Naming Rules and Restrictions for Azure Resources'" -ForegroundColor Red
      Write-Host "ERROR: " -ForegroundColor Red -NoNewline
      Write-Host "https://learn.microsoft.com/en-us/azure/azure-resource-manager/management/resource-name-rules" -ForegroundColor Yellow
      Write-Host

      throw [System.ArgumentException]::New("One of the required resource names is missing or invalid.")
    }

    return -not ($invalidFields -or $missingFields)
  })

  $attributeCollection = [System.Collections.ObjectModel.Collection[System.Attribute]]::new()
  $attributeCollection.Add($attrApp)
  $attributeCollection.Add($attrAppContainer)
  $attributeCollection.Add($attrFunction)
  $attributeCollection.Add($attrFunctionContainer)
  $attributeCollection.Add($attrValidation)

  $param = [System.Management.Automation.RuntimeDefinedParameter]::new('ResourceNames', [hashtable], $attributeCollection)
  $paramDict = [System.Management.Automation.RuntimeDefinedParameterDictionary]::new()
  $paramDict.Add('ResourceNames', $param)

  return $paramDict
}
begin {
  $ResourceNames = $PSBoundParameters['ResourceNames']
}
process {
  $AZURE_ENV_MAP = @{
    AzureCloud        = "AZURE_PUBLIC"
    AzureUSGovernment = "AZURE_US_GOV"
    USSec             = "AZURE_US_GOV_SECRET"
    AzureGermanCloud  = "AZURE_GERMANY"
    AzureChinaCloud   = "AZURE_CHINA"
  }

  # Root Directory
  $ROOT_DIR = (Get-Item $($MyInvocation.MyCommand.Path)).Directory.Parent.FullName

  # Minimum Required Azure CLI Version
  $MIN_AZ_CLI_VER = [System.Version]'2.35.0'

  # Check for Debug Flag
  $DEBUG_MODE = [bool]$PSCmdlet.MyInvocation.BoundParameters["Debug"].IsPresent

  # Set preference variables
  $ErrorActionPreference = "Stop"
  $DebugPreference = 'SilentlyContinue'
  $ProgressPreference = 'SilentlyContinue'

  # Hide Azure PowerShell SDK Warnings
  $Env:SuppressAzurePowerShellBreakingChangeWarnings = $true

  # Hide Azure PowerShell SDK & Azure CLI Survey Prompts
  $Env:AzSurveyMessage = $false
  $Env:AZURE_CORE_SURVEY_MESSAGE = $false

  # Set Log File Location
  $logPath = Join-Path -Path $ROOT_DIR -ChildPath "logs"
  New-Item -ItemType Directory -Path $logPath -Force | Out-Null

  $debugLog = Join-Path -Path $logPath -ChildPath "debug_$(Get-Date -Format `"yyyyMMddhhmmsstt`").log"
  $errorLog = Join-Path -Path $logPath -ChildPath "error_$(Get-Date -Format `"yyyyMMddhhmmsstt`").log"
  $transcriptLog = Join-Path -Path $logPath -ChildPath "deploy_$(Get-Date -Format `"yyyyMMddhhmmsstt`").log"

  $debugSetting = $DEBUG_MODE ? 'Continue' : 'SilentlyContinue'

  $containerBuildError = $false
  $deploymentSuccess = $false
  $uiRedirectPending = $false

  $GitHubUserName = 'Azure'
  $GitHubRepoName = 'ipam'
  $ZipFileName = 'ipam.zip'
  $TempFolderObj = $null

  Start-Transcript -Path $transcriptLog | Out-Null

  function Test-Location {
    param(
      [Parameter(Mandatory = $true)]
      [string]$Location
    )

    $validLocations = Get-AzLocation | Select-Object -ExpandProperty Location

    return $validLocations.Contains($Location)
  }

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

  function Invoke-WithGraphRetry {
    param(
      [Parameter(Mandatory = $true)]
      [scriptblock]$ScriptBlock,
      [Parameter(Mandatory = $false)]
      [int]$MaxAttempts = 8,
      [Parameter(Mandatory = $false)]
      [int]$BaseDelaySeconds = 2,
      [Parameter(Mandatory = $false)]
      [int]$MaxDelaySeconds = 30,
      [Parameter(Mandatory = $false)]
      [string]$RetryOnPattern
    )

    # Azure AD/Microsoft Graph is eventually consistent: a freshly created object may not yet be
    # visible to the endpoint handling a follow-up request. The Az SDK retries transport faults but
    # not these post-create reference errors, so we retry any thrown error here, backing off
    # exponentially with jitter (capped at MaxDelaySeconds) to absorb propagation delay without
    # stampeding the endpoint. Retries are silent; an exhausted retry re-throws the last error.
    # When RetryOnPattern is set, only errors whose message matches it are retried, so that
    # failures retrying can't fix (such as authorization errors) surface immediately.
    $attempt = 0

    do {
      $attempt++

      try {
        return & $ScriptBlock
      }
      catch {
        if ($attempt -ge $MaxAttempts) {
          throw $_
        }

        if ($RetryOnPattern -and ($_.Exception.Message -notmatch $RetryOnPattern)) {
          throw $_
        }

        $backoff = [Math]::Min($BaseDelaySeconds * [Math]::Pow(2, $attempt - 1), $MaxDelaySeconds)
        $jitter = Get-Random -Minimum 0.5 -Maximum 1.0

        Start-Sleep -Seconds ([int][Math]::Ceiling($backoff * $jitter))
      }
    } while ($attempt -lt $MaxAttempts)
  }

  function Deploy-IPAMApplication {
    [Diagnostics.CodeAnalysis.SuppressMessageAttribute('PSReviewUnusedParameter', 'EngineAppName', Justification = 'Consumed inside an Invoke-WithGraphRetry -ScriptBlock (New-AzADApplication -DisplayName), which PSScriptAnalyzer does not trace into.')]
    param(
      [Parameter(Mandatory = $false)]
      [string]$EngineAppName = 'ipam-engine-app',
      [Parameter(Mandatory = $false)]
      [string]$UIAppName = 'ipam-ui-app',
      [Parameter(Mandatory = $true)]
      [string]$MgmtGroupId,
      [Parameter(Mandatory = $true)]
      [string]$AzureCloud,
      [Parameter(Mandatory = $false)]
      [bool]$DisableUI = $false
    )

    $uiResourceAccess = [System.Collections.ArrayList]@(
      @{
        ResourceAppId  = "00000003-0000-0000-c000-000000000000" # Microsoft Graph
        ResourceAccess = @(
          @{
            Id   = "37f7f235-527c-4136-accd-4a02d197296e" # openid
            Type = "Scope"
          },
          @{
            Id   = "14dad69e-099b-42c9-810b-d002981feec1" # profile
            Type = "Scope"
          },
          @{
            Id   = "7427e0e9-2fba-42fe-b0c0-848c9e6a8182" # offline_access
            Type = "Scope"
          },
          @{
            Id   = "e1fe6dd8-ba31-4d61-89e7-88639da4683d" # User.Read
            Type = "Scope"
          },
          @{
            Id   = "06da0dbc-49e2-44d2-8312-53f166ab848a" # Directory.Read.All
            Type = "Scope"
          }
        )
      }
    )

    # Create IPAM UI Application (If DisableUI not specified)
    if (-not $DisableUI) {
      Write-Host "INFO: Creating Azure IPAM UI Application" -ForegroundColor Green

      $uiApp = New-AzADApplication `
        -DisplayName $UiAppName `
        -SPARedirectUri "https://replace-this-value.azurewebsites.net"
    }

    $engineResourceMap = @{
      "AZURE_PUBLIC" = @{
        ResourceAppId     = "797f4846-ba00-4fd7-ba43-dac1f8f63013" # Azure Service Management
        ResourceAccessIds = @("41094075-9dad-400e-a0bd-54e686782033") # user_impersonation
      }
      "AZURE_US_GOV" = @{
        ResourceAppId     = "40a69793-8fe6-4db1-9591-dbc5c57b17d8" # Azure Service Management
        ResourceAccessIds = @("8eb49ffc-05ac-454c-9027-8648349217dd", "e59ee429-1fb1-4054-b99f-f542e8dc9b95") # user_impersonation
      }
      "AZURE_US_GOV_SECRET" = @{
        ResourceAppId     = "797f4846-ba00-4fd7-ba43-dac1f8f63013" # Azure Service Management
        ResourceAccessIds = @("41094075-9dad-400e-a0bd-54e686782033") # user_impersonation
      }
      "AZURE_GERMANY" = @{
        ResourceAppId     = "797f4846-ba00-4fd7-ba43-dac1f8f63013" # Azure Service Management
        ResourceAccessIds = @("41094075-9dad-400e-a0bd-54e686782033") # user_impersonation
      }
      "AZURE_CHINA" = @{
        ResourceAppId     = "797f4846-ba00-4fd7-ba43-dac1f8f63013" # Azure Service Management
        ResourceAccessIds = @("41094075-9dad-400e-a0bd-54e686782033") # user_impersonation
      }
    }

    $engineResourceAppId = $engineResourceMap[$AzureCloud].ResourceAppId
    $engineResourceAccess = [System.Collections.ArrayList]@()

    foreach ($engineAccessId in  $engineResourceMap[$AzureCloud].ResourceAccessIds) {
      $access = @{
        Id   = $engineAccessId
        Type = "Scope"
      }

      $engineResourceAccess.Add($access) | Out-Null
    }

    $engineResourceAccessList = [System.Collections.ArrayList]@(
      @{
        ResourceAppId  = $engineResourceAppId
        ResourceAccess = $engineResourceAccess
      }
    )

    $engineApiGuid = New-Guid

    $knownClientApplication = @(
      $uiApp.AppId
    )

    $engineApiSettings = @{
      Oauth2PermissionScope = @(
        @{
          AdminConsentDescription = "Allows the IPAM UI to access IPAM Engine API as the signed-in user."
          AdminConsentDisplayName = "Access IPAM Engine API"
          Id                      = $engineApiGuid
          IsEnabled               = $true
          Type                    = "User"
          UserConsentDescription  = "Allow the IPAM UI to access IPAM Engine API on your behalf."
          UserConsentDisplayName  = "Access IPAM Engine API"
          Value                   = "access_as_user"
        }
      )
      # Allow Azure PowerShell/CLI to obtain access tokens
      PreAuthorizedApplication = @(
        @{
          AppId                 = "1950a258-227b-4e31-a9cf-717495945fc2" # Azure PowerShell
          DelegatedPermissionId = @( $engineApiGuid )
        },
        @{
          AppId                 = "04b07795-8ddb-461a-bbee-02f9e1bf7b46" # Azure CLI
          DelegatedPermissionId = @( $engineApiGuid )
        }
      )
      RequestedAccessTokenVersion = 2
    }

    # Add the UI App as a Known Client App (If DisableUI not specified)
    if (-not $DisableUI) {
      $engineApiSettings.Add("KnownClientApplication", $knownClientApplication)
    }

    Write-Host "INFO: Creating Azure IPAM Engine Application" -ForegroundColor Green

    # Create IPAM Engine Application
    $engineApp = Invoke-WithGraphRetry -ScriptBlock {
      New-AzADApplication `
        -DisplayName $EngineAppName `
        -Api $engineApiSettings `
        -RequiredResourceAccess $engineResourceAccessList
    }

    Write-Host "INFO: Updating Azure IPAM Engine API Endpoint" -ForegroundColor Green

    # Update IPAM Engine API Endpoint
    Invoke-WithGraphRetry -ScriptBlock {
      Update-AzADApplication -ObjectId $engineApp.Id -IdentifierUri "api://$($engineApp.AppId)"
    }

    $uiEngineApiAccess = @{
      ResourceAppId  = $engineApp.AppId
      ResourceAccess = @(
        @{
          Id   = $engineApiGuid
          Type = "Scope"
        }
      )
    }

    $uiResourceAccess.Add($uiEngineApiAccess) | Out-Null

    # Update IPAM UI Application Resource Access (If DisableUI not specified)
    if (-not $DisableUI) {
      Write-Host "INFO: Updating Azure IPAM UI Application Resource Access" -ForegroundColor Green

      Invoke-WithGraphRetry -ScriptBlock {
        Update-AzADApplication -ObjectId $uiApp.Id -RequiredResourceAccess $uiResourceAccess
      }

      $uiObject = Invoke-WithGraphRetry -ScriptBlock {
        Get-AzADApplication -ObjectId $uiApp.Id
      }
    }

    $engineObject = Invoke-WithGraphRetry -ScriptBlock {
      Get-AzADApplication -ObjectId $engineApp.Id
    }

    # Create IPAM UI Service Principal (If DisableUI not specified)
    if (-not $DisableUI) {
      Write-Host "INFO: Creating Azure IPAM UI Service Principal" -ForegroundColor Green

      Invoke-WithGraphRetry -ScriptBlock {
        $uiSpnExists = [bool](Get-AzADServicePrincipal -ApplicationId $uiApp.AppId -ErrorAction SilentlyContinue)

        if (-not $uiSpnExists) {
          New-AzADServicePrincipal -ApplicationObject $uiObject | Out-Null
        }
      }
    }

    $scope = "/providers/Microsoft.Management/managementGroups/$MgmtGroupId"

    Write-Host "INFO: Creating Azure IPAM Engine Service Principal" -ForegroundColor Green

    # Create IPAM Engine Service Principal. The Reader role is assigned separately below: if
    # New-AzADServicePrincipal -Role were used here, a failed role assignment would be caught by
    # the retry, and the next attempt would find the service principal and skip it, leaving the
    # Engine without Reader while the deployment reported success.
    $engineSpn = Invoke-WithGraphRetry -ScriptBlock {
      $existingSpn = Get-AzADServicePrincipal -ApplicationId $engineApp.AppId -ErrorAction SilentlyContinue

      if ($existingSpn) {
        return $existingSpn
      }

      New-AzADServicePrincipal -ApplicationObject $engineObject
    }

    Write-Host "INFO: Assigning Azure IPAM Engine Service Principal the Reader role" -ForegroundColor Green

    # Assign the Engine the Reader role. Setting ObjectType lets Azure Resource Manager accept a
    # service principal that hasn't replicated yet; PrincipalNotFound is still retried in case it
    # hasn't. Any other error, such as missing roleAssignments/write permission, stops the deployment.
    Invoke-WithGraphRetry -RetryOnPattern 'PrincipalNotFound|does not exist in the directory' -ScriptBlock {
      try {
        New-AzRoleAssignment `
          -ObjectId $engineSpn.Id `
          -ObjectType 'ServicePrincipal' `
          -RoleDefinitionName 'Reader' `
          -Scope $scope `
          -ErrorAction Stop `
        | Out-Null
      }
      catch {
        # A rerun, or an earlier attempt whose response was lost, may already have created it
        if ($_.Exception.Message -notmatch 'RoleAssignmentExists|role assignment already exists') {
          throw
        }
      }
    }

    Write-Host "INFO: Creating Azure IPAM Engine Secret" -ForegroundColor Green

    # Create IPAM Engine Secret
    $engineSecret = Invoke-WithGraphRetry -ScriptBlock {
      New-AzADAppCredential -ApplicationObject $engineObject -StartDate (Get-Date) -EndDate (Get-Date).AddYears(2)
    }

    if (-not $DisableUI) {
      Write-Host "INFO: Azure IPAM Engine & UI Applications/Service Principals created successfully" -ForegroundColor Green
    }
    else {
      Write-Host "INFO: Azure IPAM Engine Application/Service Principal created successfully" -ForegroundColor Green
    }

    $appDetails = @{
      EngineAppId        = $engineApp.AppId
      EngineSecret       = $engineSecret.SecretText
      EngineSecretExpiry = $engineSecret.EndDateTime.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ', [System.Globalization.CultureInfo]::InvariantCulture)
    }

    # Add UI AppID to AppDetails (If DisableUI not specified)
    if (-not $DisableUI) {
      $appDetails.Add("UIAppId", $uiApp.AppId)
    }

    return $appDetails
  }

  function Grant-AdminConsent {
    [Diagnostics.CodeAnalysis.SuppressMessageAttribute('PSReviewUnusedParameter', 'UIAppId', Justification = 'Consumed inside an Invoke-WithGraphRetry -ScriptBlock (Get-AzADServicePrincipal -ApplicationId), which PSScriptAnalyzer does not trace into.')]
    [Diagnostics.CodeAnalysis.SuppressMessageAttribute('PSReviewUnusedParameter', 'EngineAppId', Justification = 'Consumed inside an Invoke-WithGraphRetry -ScriptBlock (Get-AzADServicePrincipal -ApplicationId), which PSScriptAnalyzer does not trace into.')]
    param(
      [Parameter(Mandatory = $false)]
      [string]$UIAppId = [GUID]::Empty,
      [Parameter(Mandatory = $true)]
      [string]$EngineAppId,
      [Parameter(Mandatory = $true)]
      [string]$AzureCloud,
      [Parameter(Mandatory = $false)]
      [bool]$DisableUI = $false
    )

    $msGraphMap = @{
      AZURE_PUBLIC = @{
        Endpoint    = "graph.microsoft.com"
        Environment = "Global"
      }
      AZURE_US_GOV = @{
        Endpoint    = "graph.microsoft.us"
        Environment = "USGov"
      }
      AZURE_US_GOV_SECRET = @{
        Endpoint    = "graph.cloudapi.microsoft.scloud"
        Environment = "USSec"
      }
      AZURE_GERMANY = @{
        Endpoint    = "graph.microsoft.de"
        Environment = "Germany"
      }
      AZURE_CHINA = @{
        Endpoint    = "microsoftgraph.chinacloudapi.cn"
        Environment = "China"
      }
    }

    $uiGraphScopes = [System.Collections.ArrayList]@(
      @{
        scopeId = "00000003-0000-0000-c000-000000000000" # Microsoft Graph
        scopes  = "openid profile offline_access User.Read Directory.Read.All"
      }
    )

    $engineGraphScopes = [System.Collections.ArrayList]@(
      @{
        scopeId = "797f4846-ba00-4fd7-ba43-dac1f8f63013" # Azure Service Management
        scopes  = "user_impersonation"
      }
    )

    # Get Microsoft Graph Access Token
    $accesstoken = Get-AccessToken -Resource "https://$($msGraphMap[$AzureCloud].Endpoint)/"

    Write-Host "INFO: Logging in to Microsoft Graph" -ForegroundColor Green

    # Connect to Microsoft Graph
    Connect-MgGraph -Environment $msGraphMap[$AzureCloud].Environment -AccessToken $accesstoken | Out-Null

    # Fetch Azure IPAM UI Service Principal (If DisableUI not specified)
    if (-not $DisableUI) {
      $uiSpn = Invoke-WithGraphRetry -ScriptBlock {
        # Get-AzADServicePrincipal returns $null (without throwing) when the service principal
        # has not yet replicated, so throw to trigger a retry instead of returning an empty result.
        $spn = Get-AzADServicePrincipal -ApplicationId $UIAppId
        if (-not $spn) { throw "IPAM UI Service Principal not yet available for App ID '$UIAppId'" }
        return $spn
      }
    }

    # Fetch Azure IPAM Engine Service Principal
    $engineSpn = Invoke-WithGraphRetry -ScriptBlock {
      # Get-AzADServicePrincipal returns $null (without throwing) when the service principal
      # has not yet replicated, so throw to trigger a retry instead of returning an empty result.
      $spn = Get-AzADServicePrincipal -ApplicationId $EngineAppId
      if (-not $spn) { throw "IPAM Engine Service Principal not yet available for App ID '$EngineAppId'" }
      return $spn
    }

    # Grant admin consent for Microsoft Graph API permissions assigned to IPAM UI application (If DisableUI not specified)
    if (-not $DisableUI) {
      Write-Host "INFO: Granting admin consent for Microsoft Graph API permissions assigned to IPAM UI application" -ForegroundColor Green

      foreach ($scope in $uiGraphScopes) {
        $msGraphId = Get-AzADServicePrincipal `
          -ApplicationId $scope.scopeId

        Invoke-WithGraphRetry -ScriptBlock {
          New-MgOauth2PermissionGrant `
            -ResourceId $msGraphId.Id `
            -Scope $scope.scopes `
            -ClientId $uiSpn.Id `
            -ConsentType AllPrincipals `
          | Out-Null
        }
      }

      Write-Host "INFO: Admin consent for Microsoft Graph API permissions granted successfully" -ForegroundColor Green
    }

    # Grant admin consent to the IPAM UI application for exposed API from the IPAM Engine application (If DisableUI not specified)
    if (-not $DisableUI) {
      Write-Host "INFO: Granting admin consent to the IPAM UI application for exposed API from the IPAM Engine application" -ForegroundColor Green

      # Retry to absorb replication lag: the engine service principal was just created and may not yet
      # be visible to the Microsoft Graph endpoint processing the grant ("resourceId not found").
      Invoke-WithGraphRetry -ScriptBlock {
        New-MgOauth2PermissionGrant `
          -ResourceId $engineSpn.Id `
          -Scope "access_as_user" `
          -ClientId $uiSpn.Id `
          -ConsentType AllPrincipals `
        | Out-Null
      }

      Write-Host "INFO: Admin consent for IPAM Engine exposed API granted successfully" -ForegroundColor Green
    }

    Write-Host "INFO: Granting admin consent for Azure Service Management API permissions assigned to IPAM Engine application" -ForegroundColor Green

    # Grant admin consent for Azure Service Management API permissions assigned to IPAM Engine application
    foreach ($scope in $engineGraphScopes) {
      $msGraphId = Get-AzADServicePrincipal `
        -ApplicationId $scope.scopeId

      # Retry to absorb replication lag: the engine service principal was just created and may not yet
      # be visible to the Microsoft Graph endpoint processing the grant ("resourceId not found").
      Invoke-WithGraphRetry -ScriptBlock {
        New-MgOauth2PermissionGrant `
          -ResourceId $msGraphId.Id `
          -Scope $scope.scopes `
          -ClientId $engineSpn.Id `
          -ConsentType AllPrincipals `
        | Out-Null
      }
    }

    Write-Host "INFO: Admin consent for Azure Service Management API permissions granted successfully" -ForegroundColor Green
  }

  function Save-ParameterFile {
    param(
      [Parameter(Mandatory = $false)]
      [string]$UIAppId = [GUID]::Empty,
      [Parameter(Mandatory = $true)]
      [string]$EngineAppId,
      [Parameter(Mandatory = $true)]
      [string]$EngineSecret,
      [Parameter(Mandatory = $false)]
      [string]$EngineSecretExpiry,
      [Parameter(Mandatory = $false)]
      [bool]$DisableUI = $false
    )

    Write-Host "INFO: Populating Bicep parameter file for infrastructure deployment" -ForegroundColor Green

    # Retrieve JSON object from sample parameter file
    $parametersObject = Get-Content main.parameters.example.json | ConvertFrom-Json

    # Update Parameter Values
    $parametersObject.parameters.engineAppId.value = $EngineAppId
    $parametersObject.parameters.engineAppSecret.value = $EngineSecret
    $parametersObject.parameters.engineAppSecretExpiry.value = $EngineSecretExpiry

    if (-not $DisableUI) {
      $parametersObject.parameters.uiAppId.value = $UIAppId
      $parametersObject.parameters = $parametersObject.parameters | Select-Object -Property uiAppId, engineAppId, engineAppSecret, engineAppSecretExpiry
    }
    else {
      $parametersObject.parameters = $parametersObject.parameters | Select-Object -Property engineAppId, engineAppSecret, engineAppSecretExpiry
    }

    # Output updated parameter file for Bicep deployment
    $parametersObject | ConvertTo-Json -Depth 4 | Out-File -FilePath main.parameters.json

    Write-Host "INFO: Bicep parameter file populated successfully" -ForegroundColor Green
  }

  function Import-ParameterFile {
    param(
      [Parameter(Mandatory = $true)]
      [System.IO.FileInfo]$Path
    )

    Write-Host "INFO: Importing values from Bicep parameters file" -ForegroundColor Green

    # Retrieve JSON object from sample parameter file
    $parametersObject = Get-Content $Path | ConvertFrom-Json

    # Read Values from Parameters
    $UIAppId = $parametersObject.parameters.uiAppId.value ?? [GUID]::Empty
    $EngineAppId = $parametersObject.parameters.engineAppId.value
    $EngineSecret = $parametersObject.parameters.engineAppSecret.value
    $EngineSecretExpiry = $parametersObject.parameters.engineAppSecretExpiry.value ?? ''

    # ConvertFrom-Json turns ISO 8601 strings into DateTime objects, so convert back to the format Bicep expects.
    if ($EngineSecretExpiry -is [datetime]) {
      # Values without a time zone are UTC, as documented and as Azure Resource Manager reads them.
      if ($EngineSecretExpiry.Kind -eq [System.DateTimeKind]::Unspecified) {
        $EngineSecretExpiry = [datetime]::SpecifyKind($EngineSecretExpiry, [System.DateTimeKind]::Utc)
      }

      $expiryUtc = $EngineSecretExpiry.ToUniversalTime()
      $EngineSecretExpiry = $expiryUtc.ToString('yyyy-MM-ddTHH:mm:ssZ', [System.Globalization.CultureInfo]::InvariantCulture)

      if ($expiryUtc -lt [datetime]::UtcNow) {
        Write-Host "WARNING: The engine app registration secret in the Bicep parameter file expired on $EngineSecretExpiry" -ForegroundColor Yellow
        Write-Host "WARNING: Azure IPAM will be unable to reach Azure until the secret is rotated" -ForegroundColor Yellow
        Write-Host "WARNING: " -ForegroundColor Yellow -NoNewline
        Write-Host "https://azure.github.io/ipam/#/maintenance/README" -ForegroundColor Cyan
      }
    }
    elseif ($EngineSecretExpiry) {
      Write-Host "ERROR: The engineAppSecretExpiry value in the Bicep parameter file is not a valid date" -ForegroundColor Red
      Write-Host "ERROR: Use the UTC format yyyy-MM-ddTHH:mm:ssZ (e.g. 2028-11-03T03:51:05Z), or remove the parameter" -ForegroundColor Red
      Write-Host ""

      throw [System.ArgumentException]::New("The engineAppSecretExpiry parameter is not a valid date.")
    }
    $script:DisableUI = ($UIAppId -eq [GUID]::Empty) ? $true : $false

    if ((-not $EngineAppId) -or (-not $EngineSecret)) {
      Write-Host "ERROR: Missing required parameters from Bicep parameter file" -ForegroundColor Red
      Write-Host "ERROR: Please ensure the following parameters are present in the Bicep parameter file" -ForegroundColor Red
      Write-Host "ERROR: Required: [engineAppId, engineAppSecret]" -ForegroundColor Red
      Write-Host ""
      Write-Host "ERROR: Please refer to the deployment documentation for more information" -ForegroundColor Red
      Write-Host "ERROR: " -ForegroundColor Red -NoNewline
      Write-Host "https://azure.github.io/ipam/#/deployment/README" -ForegroundColor Yellow
      Write-Host ""

      throw [System.ArgumentException]::New("One of the required parameters are missing or invalid.")
    }

    # $deployType = $script:AsFunction ? 'Function' : 'Full'

    Write-Host "INFO: Successfully import Bicep parameter values for deployment" -ForegroundColor Green

    $appDetails = @{
      UIAppId            = $UIAppId
      EngineAppId        = $EngineAppId
      EngineSecret       = $EngineSecret
      EngineSecretExpiry = $EngineSecretExpiry
    }

    return $appDetails
  }

  function Deploy-Bicep {
    param(
      [Parameter(Mandatory = $false)]
      [string]$UIAppId = [GUID]::Empty,
      [Parameter(Mandatory = $true)]
      [string]$EngineAppId,
      [Parameter(Mandatory = $true)]
      [string]$EngineSecret,
      [Parameter(Mandatory = $false)]
      [string]$EngineSecretExpiry,
      [Parameter(Mandatory = $false)]
      [string]$NamePrefix,
      [Parameter(Mandatory = $false)]
      [string]$AzureCloud,
      [Parameter(Mandatory = $false)]
      [bool]$Function,
      [Parameter(Mandatory = $false)]
      [bool]$Native,
      [Parameter(Mandatory = $false)]
      [bool]$RunFromPackage,
      [Parameter(Mandatory = $false)]
      [bool]$PrivateAcr,
      [Parameter(Mandatory = $false)]
      [hashtable]$Tags,
      [Parameter(Mandatory = $false)]
      [hashtable]$ResourceNames
    )

    Write-Host "INFO: Deploying IPAM bicep templates" -ForegroundColor Green

    # Instantiate deployment parameter object
    $deploymentParameters = @{
      engineAppId     = $EngineAppId
      engineAppSecret = $EngineSecret
      uiAppId         = $UiAppId
    }

    if ($NamePrefix) {
      $deploymentParameters.Add('namePrefix', $NamePrefix)
    }

    if ($EngineSecretExpiry) {
      $deploymentParameters.Add('engineAppSecretExpiry', $EngineSecretExpiry)
    }

    if ($AzureCloud) {
      $deploymentParameters.Add('azureCloud', $AzureCloud)
    }

    if ($Function) {
      $deploymentParameters.Add('deployAsFunc', $Function)
    }

    if (-not $Native) {
      $deploymentParameters.Add('deployAsContainer', !$Native)
    }

    if ($RunFromPackage) {
      $deploymentParameters.Add('forceRunFromPackage', $RunFromPackage)
    }

    if ($PrivateAcr) {
      $deploymentParameters.Add('privateAcr', $PrivateAcr)
    }

    if ($Tags) {
      $deploymentParameters.Add('tags', $Tags)
    }

    if ($ResourceNames) {
      $deploymentParameters.Add('resourceNames', $ResourceNames)
    }

    $DebugPreference = $debugSetting

    # Deploy IPAM bicep template
    $deployment = & {
      New-AzSubscriptionDeployment `
        -Name "ipamInfraDeploy-$(Get-Date -Format `"yyyyMMddhhmmsstt`")" `
        -Location $location `
        -TemplateFile main.bicep `
        -TemplateParameterObject $deploymentParameters `
        5>$($DEBUG_MODE ? $debugLog : $null)
    }

    $DebugPreference = 'SilentlyContinue'

    Write-Host "INFO: IPAM bicep templates deployed successfully" -ForegroundColor Green

    return $deployment
  }

  function Get-LatestRelease {
    # The latest release and its ZIP Deploy asset, or an error saying what to do when GitHub can't be
    # reached or the asset hasn't been uploaded yet
    param(
      [Parameter(Mandatory = $true)]
      [string]$GitHubUserName,
      [Parameter(Mandatory = $true)]
      [string]$GitHubRepoName,
      [Parameter(Mandatory = $true)]
      [string]$ZipFileName
    )

    Write-Host "INFO: Target GitHub Repo is " -ForegroundColor Green -NoNewline
    Write-Host "$GitHubUserName/$GitHubRepoName" -ForegroundColor Cyan
    Write-Host "INFO: Fetching the latest release..." -ForegroundColor Green

    try {
      $release = Invoke-RestMethod -Method GET -Uri "https://api.github.com/repos/$GitHubUserName/$GitHubRepoName/releases/latest" -ErrorAction Stop
    }
    catch {
      # GitHub limits requests without a token by IP address, which a busy shared network can use up
      if ([int]$_.Exception.Response.StatusCode -in 403, 429) {
        Write-Host "ERROR: GitHub is limiting requests from your network!" -ForegroundColor Red
        Write-Host "ERROR: Try again later, or download the release yourself and pass it with -ZipFilePath" -ForegroundColor Red
        throw
      }

      Write-Host "ERROR: Unable to reach GitHub to find the latest release!" -ForegroundColor Red
      Write-Host "ERROR: Check access to api.github.com, or download the release yourself and pass it with -ZipFilePath" -ForegroundColor Red
      throw
    }

    $asset = $release.assets | Where-Object { $_.name -eq $ZipFileName } | Select-Object -First 1

    # Assets are built and uploaded by a separate workflow once a release is published
    if (-not $asset) {
      Write-Host "ERROR: Azure IPAM $($release.tag_name) doesn't include $ZipFileName yet!" -ForegroundColor Red
      Write-Host "ERROR: Release assets are uploaded a few minutes after a release is published, please try again shortly" -ForegroundColor Red
      throw "The latest release, $($release.tag_name), has no $ZipFileName asset."
    }

    return [pscustomobject]@{
      Tag   = $release.tag_name
      Asset = $asset
    }
  }

  function Test-ZipFile {
    # Whether a file is the release's ZIP Deploy asset: its SHA-256 digest when GitHub records one, otherwise its size
    param(
      [Parameter(Mandatory = $true)]
      [string]$Path,
      [Parameter(Mandatory = $true)]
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
      [Parameter(Mandatory = $true)]
      [object]$Release,
      [Parameter(Mandatory = $true)]
      [System.IO.DirectoryInfo]$AssetFolder
    )

    $ZipFilePath = Join-Path -Path $AssetFolder.FullName -ChildPath $Release.Asset.name

    Write-Host "INFO: Downloading $($Release.Tag) ZIP Archive to " -ForegroundColor Green -NoNewline
    Write-Host $ZipFilePath -ForegroundColor Cyan

    try {
      Invoke-WebRequest -Uri $Release.Asset.browser_download_url -OutFile $ZipFilePath
    }
    catch {
      Remove-Item -LiteralPath $ZipFilePath -Force -ErrorAction SilentlyContinue
      Write-Host "ERROR: Unable to download ZIP Deploy archive!" -ForegroundColor Red
      throw
    }

    if (-not (Test-ZipFile -Path $ZipFilePath -Asset $Release.Asset)) {
      Remove-Item -LiteralPath $ZipFilePath -Force -ErrorAction SilentlyContinue
      Write-Host "ERROR: The downloaded ZIP Deploy archive doesn't match the release, please try again" -ForegroundColor Red
      throw "The downloaded $($Release.Asset.name) doesn't match the size or SHA-256 digest GitHub reports for $($Release.Tag)."
    }

    return Get-Item -LiteralPath $ZipFilePath
  }

  function Publish-ZipFile {
    param(
      [Parameter(Mandatory = $true)]
      [string]$AppName,
      [Parameter(Mandatory = $true)]
      [string]$ResourceGroupName,
      [Parameter(Mandatory = $true)]
      [System.IO.FileInfo]$ZipFilePath,
      [Parameter(Mandatory = $false)]
      [switch]$UseAPI
    )

    if ($UseAPI) {
      Write-Host "INFO: Using Kudu API for ZIP Deploy" -ForegroundColor Green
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
        }
        else {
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
        Write-Host "INFO: ZIP Deploy archive successfully uploaded" -ForegroundColor Green
      }
      catch {
        if ($publishRetries -gt 0) {
          Write-Host "WARNING: Problem while uploading ZIP Deploy archive! Retrying..." -ForegroundColor Yellow
          $publishRetries--
        }
        else {
          Write-Host "ERROR: Unable to upload ZIP Deploy archive!" -ForegroundColor Red
          throw $_
        }
      }
    } while ($publishSuccess -eq $False -and $publishRetries -ge 0)
  }

  function Update-UIApplication {
    param(
      [Parameter(Mandatory = $true)]
      [string]$UIAppId,
      [Parameter(Mandatory = $true)]
      [string]$Endpoint
    )

    Write-Host "INFO: Updating UI Application with SPA configuration" -ForegroundColor Green

    $appServiceEndpoint = "https://$Endpoint"

    # Update UI Application with single-page application configuration
    Update-AzADApplication -ApplicationId $UIAppId -SPARedirectUri $appServiceEndpoint

    Write-Host "INFO: UI Application SPA configuration update complete" -ForegroundColor Green
  }

  # Main Deployment Script Section
  Write-Host

  if ($DEBUG_MODE) {
    Write-Host "DEBUG: Debug Mode Enabled" -ForegroundColor Gray
  }

  Write-Host "NOTE: IPAM Deployment Type: $($PSCmdlet.ParameterSetName)" -ForegroundColor Magenta

  try {
    # Only private ACR deployments build an image, and the public registry publishes Debian only
    if (($ContainerType -eq 'RHEL') -and (-not $PrivateAcr)) {
      Write-Host "ERROR: -ContainerType RHEL requires -PrivateACR, as the public Azure IPAM registry only provides Debian images!" -ForegroundColor Red
      exit 1
    }

    if ($PrivateAcr) {
      Write-Host "INFO: PrivateACR flag set, verifying minimum Azure CLI version" -ForegroundColor Green

      # Verify Minimum Azure CLI Version
      $azureCliVer = [System.Version](az version | ConvertFrom-Json).'azure-cli'

      if ($azureCliVer -lt $MIN_AZ_CLI_VER) {
        Write-Host "ERROR: Azure CLI must be version $MIN_AZ_CLI_VER or greater!" -ForegroundColor Red
        exit 1
      }

      Write-Host "INFO: PrivateACR flag set, verifying Azure PowerShell and Azure CLI contexts match" -ForegroundColor Green

      # Verify Azure PowerShell and Azure CLI Contexts Match
      $azureCliContext = $(az account show | ConvertFrom-Json) 2>$null

      if (-not $azureCliContext) {
        Write-Host "ERROR: Azure CLI not logged in or no subscription has been selected!" -ForegroundColor Red
        exit 1
      }

      $azureCliSub = $azureCliContext.id
      $azurePowerShellSub = (Get-AzContext).Subscription.Id

      if ($azurePowerShellSub -ne $azureCliSub) {
        Write-Host "ERROR: Azure PowerShell and Azure CLI must be set to the same context!" -ForegroundColor Red
        exit 1
      }
    }

    if ($PSCmdlet.ParameterSetName -in ('App', 'AppContainer', 'Function', 'FunctionContainer', 'AppsOnly')) {
      # Fetch Tenant ID (If Required)
      if ($MgmtGroupId) {
        Write-Host "NOTE: Management Group ID Specified" -ForegroundColor Magenta
      }
      else {
        Write-Host "INFO: Fetching Tenant ID from Azure PowerShell SDK" -ForegroundColor Green
        $script:MgmtGroupId = (Get-AzContext).Tenant.Id
      }

      Write-Host "INFO: Fetching Azure Cloud type from Azure PowerShell SDK" -ForegroundColor Green

      # Fetch Azure Cloud Type
      $azureCloud = $AZURE_ENV_MAP[(Get-AzContext).Environment.Name]

      # Verify Azure Cloud Type is Supported
      if (-not [bool]$azureCloud) {
        Write-Host "ERROR: Azure Cloud type is not currently supported!" -ForegroundColor Red
        Write-Host
        Write-Host "Azure Cloud type: " -ForegroundColor Yellow -NoNewline
        Write-Host (Get-AzContext).Environment.Name -ForegroundColor Cyan
        exit 1
      }
    }

    if ($PSCmdlet.ParameterSetName -in ('App', 'AppContainer', 'Function', 'FunctionContainer')) {
      Write-Host "INFO: Validating Azure Region selected for deployment" -ForegroundColor Green

      # Validate Azure Region
      if (Test-Location -Location $Location) {
        Write-Host "INFO: Azure Region validated successfully" -ForegroundColor Green
      }
      else {
        Write-Host "ERROR: Location provided is not a valid Azure Region!" -ForegroundColor Red
        Write-Host
        Write-Host "Azure Region: " -ForegroundColor Yellow -NoNewline
        Write-Host $Location -ForegroundColor Cyan
        exit 1
      }
    }

    # The release archive is fetched before anything is created, so a release that isn't ready yet, or a
    # failed download, stops the deployment rather than leaving infrastructure behind without its code
    if ($PSCmdlet.ParameterSetName -in ('App', 'Function') -and -not $ZipFilePath) {
      try {
        # Create a temporary folder path
        $TempFolder = Join-Path -Path TEMP:\ -ChildPath $(New-Guid)

        # Create directory if not exists
        $script:TempFolderObj = New-Item -ItemType Directory -Path $TempFolder -Force
      }
      catch {
        Write-Host "ERROR: Unable to create temp directory to store ZIP archive!" -ForegroundColor Red
        throw $_
      }

      Write-Host "INFO: Fetching latest ZIP Deploy archive..." -ForegroundColor Green

      $latestRelease = Get-LatestRelease -GitHubUserName $GitHubUserName -GitHubRepoName $GitHubRepoName -ZipFileName $ZipFileName

      $script:ZipFilePath = Get-ZipFile -Release $latestRelease -AssetFolder $TempFolderObj
    }

    if (-not $ParameterFile) {
      $appDetails = Deploy-IPAMApplication `
        -UIAppName $UIAppName `
        -EngineAppName $EngineAppName `
        -MgmtGroupId $MgmtGroupId `
        -AzureCloud $azureCloud `
        -DisableUI $DisableUI

      $consentDetails = @{
        EngineAppId = $appDetails.EngineAppId
      }

      if (-not $DisableUI) {
        $consentDetails.Add("UIAppId", $appDetails.UIAppId)
      }

      Grant-AdminConsent @consentDetails -AzureCloud $azureCloud -DisableUI $DisableUI
    }

    if ($PSCmdlet.ParameterSetName -in ('AppsOnly')) {
      Save-ParameterFile @appDetails -DisableUI $DisableUI
    }

    if ($ParameterFile) {
      $appDetails = Import-ParameterFile `
        -Path $ParameterFile
    }

    if ($PSCmdlet.ParameterSetName -in ('App', 'AppContainer', 'Function', 'FunctionContainer')) {
      $deployment = Deploy-Bicep @appDetails `
        -NamePrefix $NamePrefix `
        -AzureCloud $azureCloud `
        -PrivateAcr $PrivateAcr `
        -Function $Function `
        -Native $Native `
        -RunFromPackage $RunFromPackage `
        -Tags $Tags `
        -ResourceNames $ResourceNames
    }

    if (($PSCmdlet.ParameterSetName -notin 'AppsOnly') -and (-not $DisableUI)) {
      try {
        Update-UIApplication `
          -UIAppId $appDetails.UIAppId `
          -Endpoint $deployment.Outputs["appServiceHostName"].Value
      }
      catch {
        # An infrastructure-only run is often made by someone who can't change the UI app registration,
        # and the infrastructure is already deployed by now, so finish the deployment and leave the
        # redirect URI as a post-deployment task rather than failing.
        if (-not $ParameterFile) {
          throw
        }

        $_ | Out-File -FilePath $errorLog -Append
        Write-Host "WARNING: Unable to update the UI app registration's redirect URI, see the post deployment tasks below" -ForegroundColor Yellow

        $uiRedirectPending = $true
      }
    }

    if ($PSCmdlet.ParameterSetName -in ('App', 'Function')) {
      $script:ZipFilePath = Get-Item -Path $ZipFilePath

      Write-Host "INFO: Uploading ZIP Deploy archive..." -ForegroundColor Green

      try {
        Publish-ZipFile -AppName $deployment.Outputs["appServiceName"].Value -ResourceGroupName $deployment.Outputs["resourceGroupName"].Value -ZipFilePath $ZipFilePath
      }
      catch {
        Write-Host "SWITCH: Retrying ZIP Deploy with Kudu API..." -ForegroundColor Blue
        Publish-ZipFile -AppName $deployment.Outputs["appServiceName"].Value -ResourceGroupName $deployment.Outputs["resourceGroupName"].Value -ZipFilePath $ZipFilePath -UseAPI
      }

      if ($TempFolderObj) {
        Write-Host "INFO: Cleaning up temporary directory" -ForegroundColor Green
        Remove-Item -LiteralPath $TempFolderObj.FullName -Force -Recurse -ErrorAction SilentlyContinue
        $script:TempFolderObj = $null
      }
    }

    if ($PSCmdlet.ParameterSetName -in ('AppContainer', 'FunctionContainer') -and $PrivateAcr) {
      Write-Host "INFO: Building and pushing container image to Azure Container Registry" -ForegroundColor Green

      $containerMap = @{
        Debian = @{
          Extension = 'deb'
          Port      = 8080
          Images    = @{
            Build = 'node:22-slim'
            Serve = 'python:3.12-slim-trixie'
          }
        }
        RHEL = @{
          Extension = 'rhel'
          Port      = 8080
          Images    = @{
            Build = 'registry.access.redhat.com/ubi9/nodejs-22'
            Serve = 'registry.access.redhat.com/ubi9/python-312'
          }
        }
      }

      $dockerFile = 'Dockerfile.' + $containerMap[$ContainerType].Extension
      $dockerFilePath = Join-Path -Path $ROOT_DIR -ChildPath $dockerFile
      $dockerFileFunc = Join-Path -Path $ROOT_DIR -ChildPath 'Dockerfile.func'

      # Tag the image with the version being deployed, and label it with that version and its database schema,
      # as update.ps1 and the release workflow do
      $engineVersionFile = Join-Path -Path $ROOT_DIR -ChildPath 'engine' -AdditionalChildPath 'app', 'version.json'
      $engineVersion = Get-Content -Path $engineVersionFile | ConvertFrom-Json
      $ipamVersion = $engineVersion.app
      $ipamSchema = $engineVersion.schema

      if ($Function) {
        Write-Host "INFO: Building Function container..." -ForegroundColor Green

        $funcBuildOutput = $(
          az acr build -r $deployment.Outputs["acrName"].Value `
            -t ipamfunc:$ipamVersion `
            -t ipamfunc:latest `
            -f $dockerFileFunc $ROOT_DIR `
            --build-arg IPAM_VERSION=$ipamVersion `
            --build-arg IPAM_SCHEMA=$ipamSchema `
            --no-logs
        ) *>&1

        if ($LASTEXITCODE -ne 0) {
          $buildId = Get-AcrBuildId -BuildOutput $funcBuildOutput

          if ($buildId) {
            Write-Host "ERROR: Container build process failed, fetching error logs..." -ForegroundColor Red

            try {
              $buildLogs = Get-BuildLog `
                -SubscriptionId $deployment.Outputs["subscriptionId"].Value `
                -ResourceGroupName $deployment.Outputs["resourceGroupName"].Value `
                -RegistryName $deployment.Outputs["acrName"].Value `
                -BuildId $buildId

              $buildLogs | Out-File -FilePath $errorLog -Append
            }
            catch {
              Write-Host "ERROR: Unable to fetch the container build logs: $($_.Exception.Message)" -ForegroundColor Red
              "Unable to fetch the logs for container build ${buildId}: $($_.Exception.Message)" | Out-File -FilePath $errorLog -Append
            }
          }
          else {
            Write-Host "ERROR: Container build process failed before it was queued, so it has no build log" -ForegroundColor Red
            $funcBuildOutput | Out-File -FilePath $errorLog -Append
          }

          $script:containerBuildError = $true
        }
        else {
          Write-Host "INFO: Function container image build and push completed successfully" -ForegroundColor Green
        }

        if (-not $containerBuildError) {
          Write-Host "INFO: Restarting Function App" -ForegroundColor Green

          # Restart-AzFunctionApp first downloads the Functions runtime stacks, and fails whenever Azure adds one it doesn't recognize
          Restart-AzWebApp -Name $deployment.Outputs["appServiceName"].Value -ResourceGroupName $deployment.Outputs["resourceGroupName"].Value | Out-Null
        }
      }
      else {
        Write-Host "INFO: Building App container (" -ForegroundColor Green -NoNewline
        Write-Host $ContainerType.ToLower() -ForegroundColor Cyan -NoNewline
        Write-Host ")..." -ForegroundColor Green

        $appBuildOutput = $(
          az acr build -r $deployment.Outputs["acrName"].Value `
            -t ipam:$ipamVersion `
            -t ipam:latest `
            -f $dockerFilePath $ROOT_DIR `
            --build-arg PORT=$($containerMap[$ContainerType].Port) `
            --build-arg BUILD_IMAGE=$($containerMap[$ContainerType].Images.Build) `
            --build-arg SERVE_IMAGE=$($containerMap[$ContainerType].Images.Serve) `
            --build-arg IPAM_VERSION=$ipamVersion `
            --build-arg IPAM_SCHEMA=$ipamSchema `
            --no-logs
        ) *>&1

        if ($LASTEXITCODE -ne 0) {
          $buildId = Get-AcrBuildId -BuildOutput $appBuildOutput

          if ($buildId) {
            Write-Host "ERROR: Container build process failed, fetching error logs..." -ForegroundColor Red

            try {
              $buildLogs = Get-BuildLog `
                -SubscriptionId $deployment.Outputs["subscriptionId"].Value `
                -ResourceGroupName $deployment.Outputs["resourceGroupName"].Value `
                -RegistryName $deployment.Outputs["acrName"].Value `
                -BuildId $buildId

              $buildLogs | Out-File -FilePath $errorLog -Append
            }
            catch {
              Write-Host "ERROR: Unable to fetch the container build logs: $($_.Exception.Message)" -ForegroundColor Red
              "Unable to fetch the logs for container build ${buildId}: $($_.Exception.Message)" | Out-File -FilePath $errorLog -Append
            }
          }
          else {
            Write-Host "ERROR: Container build process failed before it was queued, so it has no build log" -ForegroundColor Red
            $appBuildOutput | Out-File -FilePath $errorLog -Append
          }

          $script:containerBuildError = $true
        }
        else {
          Write-Host "INFO: App container image build and push completed successfully" -ForegroundColor Green
        }

        if (-not $containerBuildError) {
          Write-Host "INFO: Restarting App Service" -ForegroundColor Green

          Restart-AzWebApp -Name $deployment.Outputs["appServiceName"].Value -ResourceGroupName $deployment.Outputs["resourceGroupName"].Value | Out-Null
        }
      }
    }

    if (-not $containerBuildError) {
      Write-Host "INFO: Azure IPAM Solution deployed successfully" -ForegroundColor Green
    }
    else {
      Write-Host "WARNING: Azure IPAM Solution deployed with errors, see logs for details!" -ForegroundColor Yellow
      Write-Host "Run Log: $transcriptLog" -ForegroundColor Yellow
      Write-Host "Error Log: $errorLog" -ForegroundColor Yellow
    }

    if ($uiRedirectPending) {
      $updateUrl = "https://portal.azure.com/#view/Microsoft_AAD_RegisteredApps/ApplicationMenuBlade/~/Authentication/appId/$($appDetails.UIAppId)"
      $updateAddr = "https://$($deployment.Outputs["appServiceHostName"].Value)"

      Write-Host
      Write-Host "POST DEPLOYMENT TASKS:" -ForegroundColor Yellow
      Write-Host "##############################################" -ForegroundColor Yellow
      Write-Host "Ask someone who manages the UI app registration to open:" -ForegroundColor Cyan
      Write-Host $updateUrl -ForegroundColor White
      Write-Host "And add this Single-page application Redirect URI:" -ForegroundColor Cyan
      Write-Host $updateAddr -ForegroundColor White
      Write-Host "##############################################" -ForegroundColor Yellow
    }

    if ($PSCmdlet.ParameterSetName -in ('App', 'Function')) {
      Write-Host
      Write-Host "NOTE: Please allow ~5 minutes for the Azure IPAM service to become available" -ForegroundColor Yellow
    }

    $script:deploymentSuccess = $true
  }
  catch {
    $_ | Out-File -FilePath $errorLog -Append
    Write-Host "ERROR: Unable to deploy Azure IPAM solution due to an exception, see logs for detailed information!" -ForegroundColor Red
    Write-Host "Run Log: $transcriptLog" -ForegroundColor Red
    Write-Host "Error Log: $errorLog" -ForegroundColor Red

    if ($DEBUG_MODE) {
      Write-Host "Debug Log: $debugLog" -ForegroundColor Red
    }

    if ($env:CI) {
      Write-Host $_.ToString()
    }

    exit 1
  }
  finally {
    if ($TempFolderObj) {
      Remove-Item -LiteralPath $TempFolderObj.FullName -Force -Recurse -ErrorAction SilentlyContinue
    }

    Write-Host
    Stop-Transcript | Out-Null

    if (($PSCmdlet.ParameterSetName -notin 'AppsOnly') -and $script:deploymentSuccess) {
      Write-Output "ipamURL=https://$($deployment.Outputs["appServiceHostName"].Value)" >> $env:GITHUB_OUTPUT
      Write-Output "ipamUIAppId=$($appDetails.UIAppId)" >> $env:GITHUB_OUTPUT
      Write-Output "ipamEngineAppId=$($appDetails.EngineAppId)" >> $env:GITHUB_OUTPUT
      Write-Output "ipamSuffix=$($deployment.Outputs["suffix"].Value)" >> $env:GITHUB_OUTPUT
      Write-Output "ipamResourceGroup=$($deployment.Outputs["resourceGroupName"].Value)" >> $env:GITHUB_OUTPUT
    }
  }
}
