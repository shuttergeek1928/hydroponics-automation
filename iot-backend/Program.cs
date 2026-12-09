using System;
using System.IO;
using System.Text.Json.Serialization;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.EntityFrameworkCore;
using IoTBackend.Data;
using IoTBackend.Hubs;
using IoTBackend.Services;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddControllers()
    .AddJsonOptions(options =>
    {
        options.JsonSerializerOptions.ReferenceHandler = ReferenceHandler.IgnoreCycles;
    });

builder.Services.AddSignalR()
    .AddJsonProtocol(options =>
    {
        options.PayloadSerializerOptions.ReferenceHandler = ReferenceHandler.IgnoreCycles;
    });

builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen();

builder.Services.AddDbContext<IoTDbContext>(options =>
    options.UseSqlServer(
        builder.Configuration.GetConnectionString("DefaultConnection"),
        sqlOptions => sqlOptions.EnableRetryOnFailure()));

builder.Services.AddSingleton<IRealtimeBroadcaster, RealtimeBroadcaster>();
builder.Services.AddSingleton<IRuntimeStateStore, RuntimeStateStore>();
builder.Services.AddSingleton<TelemetryRetentionService>();
builder.Services.AddSingleton<ITelemetryRollupService>(sp => sp.GetRequiredService<TelemetryRetentionService>());
builder.Services.AddHostedService(sp => sp.GetRequiredService<TelemetryRetentionService>());

builder.Services.AddSingleton<HardwareSimulatorService>();
builder.Services.AddSingleton<IHardwareSimulatorService>(sp => sp.GetRequiredService<HardwareSimulatorService>());
builder.Services.AddHostedService(sp => sp.GetRequiredService<HardwareSimulatorService>());

builder.Services.AddSingleton<IDeviceAuthenticator, DeviceAuthenticator>();
builder.Services.AddSingleton<IDeviceChannel, DeviceChannel>();
builder.Services.AddScoped<IDeviceService, DeviceService>();
builder.Services.AddHostedService<DeviceWatchdogService>();
builder.Services.AddHostedService<ScheduleAutomationService>();

builder.Services.AddCors(options =>
{
    options.AddPolicy("FrontendCors", policy =>
        policy.SetIsOriginAllowed(_ => true)
            .AllowAnyHeader()
            .AllowAnyMethod()
            .AllowCredentials());
});

var app = builder.Build();

using (var scope = app.Services.CreateScope())
{
    var logger = scope.ServiceProvider.GetRequiredService<ILogger<Program>>();
    try
    {
        var db = scope.ServiceProvider.GetRequiredService<IoTDbContext>();
        await db.Database.MigrateAsync();
        await DbSeeder.SeedAsync(db);

        var stateStore = scope.ServiceProvider.GetRequiredService<IRuntimeStateStore>();
        await stateStore.EnsureInitializedAsync();
    }
    catch (Exception ex)
    {
        logger.LogWarning(ex, "Database migration or seeding failed at startup; continuing without blocking host startup.");
    }
}

app.UseForwardedHeaders(new ForwardedHeadersOptions
{
    ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto,
    ForwardLimit = 2
});

if (app.Environment.IsDevelopment())
{
    app.UseSwagger();
    app.UseSwaggerUI();
}

app.UseDefaultFiles();
app.UseStaticFiles();

app.UseRouting();
app.UseCors("FrontendCors");
app.UseWebSockets(new WebSocketOptions { KeepAliveInterval = TimeSpan.FromSeconds(20) });
app.UseAuthorization();
app.MapGet("/health", () => Results.Ok(new { status = "healthy", utc = DateTime.UtcNow }));
app.MapControllers();
app.Map("/ws/device", async (HttpContext ctx, IDeviceChannel channel, IDeviceAuthenticator auth) =>
{
    var deviceId = ctx.Request.Query["device_id"].ToString().Trim();
    if (!ctx.WebSockets.IsWebSocketRequest || string.IsNullOrEmpty(deviceId))
    {
        return Results.BadRequest(new { message = "WebSocket upgrade with device_id is required" });
    }
    if (!auth.IsAuthorized(deviceId, ctx.Request.Headers[DeviceAuthenticator.HeaderName].ToString()))
    {
        return Results.Unauthorized();
    }
    await channel.HandleAsync(ctx, deviceId);
    return Results.Empty;
});
app.MapHub<HydroponicsHub>("/hubs/hydroponics");

var webRoot = app.Environment.WebRootPath ?? Path.Combine(app.Environment.ContentRootPath, "wwwroot");
if (File.Exists(Path.Combine(webRoot, "index.html")))
{
    app.MapFallbackToFile("index.html");
}

app.Run();
