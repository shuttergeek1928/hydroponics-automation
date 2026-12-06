<#
.SYNOPSIS
    Provisions Azure SQL Database + a single Azure App Service (hosting both Next.js UI & .NET 10 Backend)
    and deploys HydroFlow in one command.

.EXAMPLE
    .\deploy\azure-deploy.ps1 `
        -ResourceGroup "rg-hydroflow" `
        -Location "centralindia" `
        -AppName "hydroflow-iot-001" `
        -SqlServerName "hydroflow-sql-001" `
        -SqlAdminPassword "YourStrongPassword!123"
#>

param(
    [Parameter(Mandatory = $true)]
    [string]$ResourceGroup,

    [Parameter(Mandatory = $false)]
    [string]$Location = "centralindia",

    [Parameter(Mandatory = $true)]
    [string]$AppName,

    [Parameter(Mandatory = $true)]
    [string]$SqlServerName,

    [Parameter(Mandatory = $false)]
    [string]$SqlDatabaseName = "HydroponicsDb",

    [Parameter(Mandatory = $false)]
    [string]$SqlAdminUser = "hydroadmin",

    [Parameter(Mandatory = $true)]
    [string]$SqlAdminPassword,

    [Parameter(Mandatory = $false)]
    [string]$AppServicePlanName = "",

    [Parameter(Mandatory = $false)]
    [ValidateSet("B1", "B2", "S1", "F1")]
    [string]$AppServiceSku = "B1",

    [Parameter(Mandatory = $false)]
    [string]$SqlEdition = "Basic",

    [Parameter(Mandatory = $false)]
    [switch]$SkipProvisioning
)

$ErrorActionPreference = "Stop"

if ([string]::IsNullOrWhiteSpace($AppServicePlanName)) {
    $AppServicePlanName = "$AppName-plan"
}

$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
Set-Location $RepoRoot

Write-Host "============================================================" -ForegroundColor Cyan
Write-Host "  HydroFlow — Azure App Service + Azure SQL Deployment" -ForegroundColor Cyan
Write-Host "============================================================" -ForegroundColor Cyan

# Verify Azure CLI login
az account show --output none 2>$null
if ($LASTEXITCODE -ne 0) {
    Write-Host "Logging into Azure CLI..." -ForegroundColor Yellow
    az login | Out-Null
}

if (-not $SkipProvisioning) {
    Write-Host "`n[1/6] Creating Resource Group '$ResourceGroup' in '$Location'..." -ForegroundColor Green
    az group create --name $ResourceGroup --location $Location --output none

    Write-Host "[2/6] Provisioning Azure SQL Server '$SqlServerName' and DB '$SqlDatabaseName' ($SqlEdition)..." -ForegroundColor Green
    az sql server create `
        --name $SqlServerName `
        --resource-group $ResourceGroup `
        --location $Location `
        --admin-user $SqlAdminUser `
        --admin-password $SqlAdminPassword `
        --output none

    # Allow Azure App Service to reach Azure SQL Server
    az sql server firewall-rule create `
        --resource-group $ResourceGroup `
        --server $SqlServerName `
        --name "AllowAzureServices" `
        --start-ip-address 0.0.0.0 `
        --end-ip-address 0.0.0.0 `
        --output none

    az sql db create `
        --resource-group $ResourceGroup `
        --server $SqlServerName `
        --name $SqlDatabaseName `
        --edition $SqlEdition `
        --max-size 2GB `
        --output none

    Write-Host "[3/6] Creating Linux App Service Plan '$AppServicePlanName' ($AppServiceSku)..." -ForegroundColor Green
    az appservice plan create `
        --name $AppServicePlanName `
        --resource-group $ResourceGroup `
        --location $Location `
        --is-linux `
        --sku $AppServiceSku `
        --output none

    Write-Host "[4/6] Creating Web App '$AppName' (DOTNETCORE:10.0)..." -ForegroundColor Green
    az webapp create `
        --resource-group $ResourceGroup `
        --plan $AppServicePlanName `
        --name $AppName `
        --runtime "DOTNETCORE:10.0" `
        --output none

    Write-Host "[5/6] Configuring WebSockets, HTTPS, Always On, Health Check & SQL Connection String..." -ForegroundColor Green
    $ConnectionString = "Server=tcp:$SqlServerName.database.windows.net,1433;Initial Catalog=$SqlDatabaseName;Persist Security Info=False;User ID=$SqlAdminUser;Password=$SqlAdminPassword;MultipleActiveResultSets=True;Encrypt=True;TrustServerCertificate=False;Connection Timeout=30;"

    az webapp config connection-string set `
        --resource-group $ResourceGroup `
        --name $AppName `
        --connection-string-type SQLAzure `
        --settings DefaultConnection="$ConnectionString" `
        --output none

    az webapp config appsettings set `
        --resource-group $ResourceGroup `
        --name $AppName `
        --settings ASPNETCORE_ENVIRONMENT="Production" SCM_DO_BUILD_DURING_DEPLOYMENT="false" `
        --output none

    # Enable WebSockets (required for SignalR real-time updates) and Health Check
    $AlwaysOnArg = if ($AppServiceSku -eq "F1") { "false" } else { "true" }
    az webapp config set `
        --resource-group $ResourceGroup `
        --name $AppName `
        --web-sockets-enabled true `
        --always-on $AlwaysOnArg `
        --http20-enabled true `
        --output none

    az webapp update `
        --resource-group $ResourceGroup `
        --name $AppName `
        --https-only true `
        --output none

    az resource update `
        --resource-group $ResourceGroup `
        --name $AppName `
        --resource-type "Microsoft.Web/sites" `
        --set properties.siteConfig.healthCheckPath="/health" `
        --output none
}

Write-Host "[6/6] Building unified UI + Backend package and deploying to Azure App Service..." -ForegroundColor Green
& cmd /c "scripts\build-unified.bat"
if ($LASTEXITCODE -ne 0) {
    throw "Unified build failed."
}

az webapp deploy `
    --resource-group $ResourceGroup `
    --name $AppName `
    --src-path "deploy-package.zip" `
    --type zip `
    --async false

$AppUrl = "https://$AppName.azurewebsites.net"

Write-Host "`n============================================================" -ForegroundColor Cyan
Write-Host "  Deployment Complete!" -ForegroundColor Green
Write-Host "------------------------------------------------------------" -ForegroundColor Cyan
Write-Host "  Phone & Laptop URL : $AppUrl" -ForegroundColor White
Write-Host "  Health Endpoint    : $AppUrl/health" -ForegroundColor White
Write-Host "  SignalR Hub        : $AppUrl/hubs/hydroponics" -ForegroundColor White
Write-Host "  ESP32 serverURL    : $AppUrl/api" -ForegroundColor Yellow
Write-Host "============================================================" -ForegroundColor Cyan
Write-Host "Update 'serverURL' in firmware/ESP32Firmware/ESP32Firmware.ino to:" -ForegroundColor Gray
Write-Host "  const char *serverURL = `"$AppUrl/api`";" -ForegroundColor Yellow
