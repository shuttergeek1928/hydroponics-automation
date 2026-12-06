# Deploying HydroFlow to Azure App Service + Azure SQL Database

This guide deploys **both the Next.js UI and the ASP.NET Core 10 Backend + SignalR Hub on a single Azure App Service**, backed by **Azure SQL Database** — ideal for low-traffic personal or single-site polyhouse deployments accessible from **phone, laptop, and ESP32** anywhere with internet access.

---

## Architecture (Single App Service)

```mermaid
flowchart LR
    Phone["Phone / Laptop Browser"] -- "HTTPS + WebSockets (SignalR)" --> AppService["Azure App Service (Linux B1, .NET 10)"]
    ESP32["Physical ESP32 Node"] -- "HTTPS POST /api/sensor-data & GET /api/commands" --> AppService
    AppService -- "EF Core 10 (TLS)" --> SqlDb[("Azure SQL Database (Basic)")]
```

- **Unified Hosting:** `scripts/build-unified.bat` exports the Next.js frontend as static files into `iot-backend/wwwroot/` and publishes a single `.NET 10` web app.
- **Same-Origin Zero-Config:** Because the UI and API share `https://<your-app>.azurewebsites.net`, phones and laptops automatically connect to the API and SignalR hub without manual URL settings or CORS issues.
- **Auto-Migration:** On startup, `Program.cs` runs `db.Database.MigrateAsync()` and `DbSeeder.SeedAsync(db)` automatically against Azure SQL Database.

### Recommended Low-Traffic Tier
- **Azure App Service Plan:** Linux **B1** (Basic) — supports **Always On** (keeps background watchdog & schedule workers running 24/7) and **WebSockets** (for SignalR).
- **Azure SQL Database:** **Basic** (2 GB, ~\$5/month) or **Serverless General Purpose**.

---

## Option 1: Manual Deployment via Azure Portal (Step-by-Step)

You can deploy everything directly from [portal.azure.com](https://portal.azure.com) without using Azure CLI.

### Step 1: Build the Unified Package Locally
From the repository root, run:

```bat
scripts\build-unified.bat
```

This builds the Next.js frontend into `iot-backend/wwwroot/`, publishes the `.NET 10` backend, and produces **`deploy-package.zip`** in the repo root.

---

### Step 2: Create Azure SQL Database
1. Open [portal.azure.com](https://portal.azure.com) -> click **Create a resource** -> search for **SQL Database** -> click **Create**.
2. **Basics tab:**
   - **Resource group:** Create a new one (e.g., `rg-hydroflow`).
   - **Database name:** `HydroponicsDb`.
   - **Server:** Click **Create new**:
     - Enter a unique server name (e.g., `hydroflow-sql-001`).
     - Choose a region close to you (e.g., `Central India`).
     - **Authentication method:** Select **Use SQL authentication**, and set an admin login (e.g., `hydroadmin`) and strong password. Click **OK**.
   - **Compute + storage:** Click **Configure database** -> select **Basic** (2 GB, lowest cost ~\$5/month) or **Serverless** -> click **Apply**.
   - **Backup storage redundancy:** Select **Locally-redundant backup storage** (cheapest).
3. **Networking tab:**
   - **Connectivity method:** **Public endpoint**.
   - **Allow Azure services and resources to access this server:** **Yes** (required so App Service can connect).
   - *(Optional)* **Add current client IP address:** **Yes** (if you want to inspect the DB from SSMS/Azure Data Studio).
4. Click **Review + create** -> **Create**.
5. Once deployed, open the **HydroponicsDb** resource -> **Settings -> Connection strings** -> copy the **ADO.NET (SQL authentication)** string and replace `{your_password}` with your SQL admin password.

---

### Step 3: Create the Azure App Service (UI + Backend Together)
1. In Azure Portal -> **Create a resource** -> search for **Web App** -> click **Create**.
2. **Basics tab:**
   - **Resource group:** Select the same group (`rg-hydroflow`).
   - **Name:** Enter a globally unique app name (e.g., `hydroflow-iot-001`). Your URL will be `https://hydroflow-iot-001.azurewebsites.net`.
   - **Publish:** **Code**.
   - **Runtime stack:** **.NET 10 (LTS)**.
   - **Operating System:** **Linux**.
   - **Region:** Same region as your SQL Database (keeps DB latency < 2 ms).
   - **Pricing plans:** Select **Basic B1** (supports **Always On** and **WebSockets** for SignalR).
3. Click **Review + create** -> **Create**.

---

### Step 4: Configure Database, SignalR WebSockets & Startup
Open your newly created **Web App** in Azure Portal and configure:

1. **Database Connection String:**
   - Go to **Settings -> Environment variables** -> **Connection strings** tab -> click **+ Add**.
   - **Name:** `DefaultConnection`
   - **Value:** Paste the ADO.NET connection string from Step 2 (with your actual password).
   - **Type:** `SQLAzure`
   - Click **Apply**, then **Confirm**.
2. **App Settings (Environment):**
   - Stay in **Settings -> Environment variables** -> **App settings** tab -> click **+ Add** for each:
     - **Name:** `ASPNETCORE_ENVIRONMENT` | **Value:** `Production`
     - **Name:** `SCM_DO_BUILD_DURING_DEPLOYMENT` | **Value:** `false` *(tells Linux Kudu to extract your pre-built zip directly instead of running Oryx source build)*
   - Click **Apply**, then **Confirm**.
3. **General Settings (WebSockets & Always On):**
   - Go to **Settings -> Configuration** -> **General settings** tab:
     - **Web sockets:** **On** *(required for live SignalR updates)*.
     - **Always on:** **On** *(keeps the Device Watchdog and Schedule Automation workers running 24/7)*.
     - **HTTP version:** **2.0**.
   - Click **Save**.
4. **HTTPS Only:**
   - Go to **Settings -> Configuration** (or **Settings -> TLS/SSL settings**) -> set **HTTPS Only** to **On**.
5. **Health Check (Recommended):**
   - Go to **Monitoring -> Health check** -> check **Enable** -> set **Path** to `/health` -> click **Save**.

---

### Step 5: Upload `deploy-package.zip` in the Portal
1. In your Web App, go to **Development Tools -> Advanced Tools** -> click **Go ->** (this opens the Kudu console in a new tab).
2. In Kudu, open **Tools -> Zip Push Deploy** (or navigate directly to `https://<your-app-name>.scm.azurewebsites.net/ZipDeployUI`).
3. **Drag and drop `deploy-package.zip`** onto the file list area at the top of the page.
4. Wait ~20–40 seconds until the deployment status shows **Deployment successful**.
5. Back in the Azure Portal Web App **Overview** page, click **Restart** (first boot automatically runs EF Core migrations and seeds Azure SQL Database).

---

### Step 6: Verify from Laptop & Phone
1. Open `https://<your-app-name>.azurewebsites.net/health` — you should see `{"status":"healthy","utc":"..."}`.
2. Open `https://<your-app-name>.azurewebsites.net` on your **laptop or phone** — the UI will automatically connect to the same-origin API and SignalR hub with no manual configuration.
3. For future code updates, simply re-run `scripts\build-unified.bat` and drag-and-drop the new `deploy-package.zip` into Kudu **Zip Push Deploy**.

---

## Option 2: One-Command Azure CLI Deployment

### Prerequisites
1. [Azure CLI](https://learn.microsoft.com/en-us/cli/azure/install-azure-cli) installed (`az --version`).
2. `.NET 10 SDK` and `Node.js 20+` installed locally.

### Run the Deployment Script
From PowerShell in the repository root:

```powershell
.\deploy\azure-deploy.ps1 `
    -ResourceGroup "rg-hydroflow" `
    -Location "centralindia" `
    -AppName "hydroflow-iot-001" `
    -SqlServerName "hydroflow-sql-001" `
    -SqlAdminPassword "YourStrongPassword!123"
```

> Replace `hydroflow-iot-001` and `hydroflow-sql-001` with globally unique lowercase names.

For subsequent code updates (skipping resource creation):
```powershell
.\deploy\azure-deploy.ps1 `
    -ResourceGroup "rg-hydroflow" `
    -AppName "hydroflow-iot-001" `
    -SqlServerName "hydroflow-sql-001" `
    -SqlAdminPassword "YourStrongPassword!123" `
    -SkipProvisioning
```

---

## Option 3: Automated GitHub Actions Deployment

A workflow is included at `.github/workflows/azure-deploy.yml`:
1. In the Azure Portal, open your Web App -> **Download publish profile**.
2. In your GitHub repository -> **Settings -> Secrets and variables -> Actions**:
   - Add **Secret** `AZURE_WEBAPP_PUBLISH_PROFILE` with the downloaded XML contents.
   - Add **Variable** `AZURE_WEBAPP_NAME` with your App Service name (e.g., `hydroflow-iot-001`).
3. Push to `main` (or trigger manually via **Actions -> Deploy Unified App to Azure App Service**).

---

## Connecting Your Physical ESP32 to Azure

`firmware/ESP32Firmware/ESP32Firmware.ino` automatically detects `https://` URLs and uses `WiFiClientSecure`.

1. Open `firmware/ESP32Firmware/ESP32Firmware.ino`.
2. Update `serverURL` to your Azure App Service URL:
   ```cpp
   const char *serverURL = "https://<your-app>.azurewebsites.net/api";
   ```
3. Flash to your ESP32. It will now report telemetry and receive pump/LED/GPIO commands over HTTPS from any Wi-Fi network.

---

## Testing the Unified Build Locally Before Deploying

You can test the exact single-server Azure bundle locally on port `5119`:

```bat
run.bat --unified
```

Then open `http://localhost:5119` on your laptop or `http://<your-lan-ip>:5119` on your phone.
