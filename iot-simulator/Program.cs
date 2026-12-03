using System;
using System.Collections.Generic;
using System.Globalization;
using System.Net;
using System.Net.Http;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Threading;
using System.Threading.Tasks;

namespace IoTSimulator
{
    internal class Program
    {
        private const string FirmwareVersion = "2.0.0-cli";
        private const string ActiveSensors = "ph,tds,temperature,waterLevel,dissolvedOxygen,ambientTemp,humidity,moisture";
        private const int StatusLedPin = 2;
        private const int PumpRelayPin = 26;

        private static readonly HashSet<int> SafeOutputGpios = new()
        {
            2, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27
        };

        private static readonly HttpClient Client = new()
        {
            Timeout = TimeSpan.FromSeconds(3)
        };

        private static readonly JsonSerializerOptions JsonOptions = new()
        {
            PropertyNameCaseInsensitive = true
        };

        private static string baseUrl = "http://localhost:5119/api";
        private static string deviceId = "ESP32_CLI_SIM_001";
        private static int sensorIntervalMs = 2000;

        // Actuator & loop synchronization state
        private static readonly object StateLock = new();
        private static readonly object LoopSignalLock = new();
        private static readonly SemaphoreSlim HttpCycleLock = new(1, 1);
        private static bool isPumpOn = false;
        private static bool isLedOn = false;
        private static readonly Dictionary<int, bool> GpioStates = new();
        private static CancellationTokenSource? pumpTimerCts;
        private static CancellationTokenSource? delayCts;
        private static bool telemetryDirty = false;

        // Smooth random-walk sensor state
        private static readonly Random Rng = new();
        private static float waterTemp = 22.4f;
        private static float ph = 6.05f;
        private static float tds = 980.0f;
        private static float waterLevel = 82.0f;
        private static float dissolvedOxygen = 7.10f;
        private static float ambientTemp = 25.0f;
        private static float humidity = 60.0f;
        private static float moisture = 68.0f;

        // Throttled error logging state
        private static DateTime lastTelemetryErrorLog = DateTime.MinValue;
        private static DateTime lastPollErrorLog = DateTime.MinValue;
        private static bool telemetryOffline = false;
        private static bool pollingOffline = false;

        private static readonly CancellationTokenSource AppCts = new();

        private static async Task Main(string[] args)
        {
            baseUrl = ResolveBaseUrl(args);
            deviceId = ResolveDeviceId(args);

            Console.CancelKeyPress += (_, e) =>
            {
                e.Cancel = true;
                AppCts.Cancel();
            };

            Console.WriteLine("========================================");
            Console.WriteLine("🌱 Hydroponics ESP32 CLI Simulator");
            Console.WriteLine($"📱 Device ID: {deviceId}");
            Console.WriteLine($"🌐 Backend:   {baseUrl}");
            Console.WriteLine($"⏱️  Interval:  {sensorIntervalMs} ms");
            Console.WriteLine($"🧩 Firmware:  {FirmwareVersion}");
            Console.WriteLine("========================================");
            Console.WriteLine();

            var sensorTask = RunSensorLoopAsync(AppCts.Token);
            var commandTask = RunCommandPollingAsync(AppCts.Token);

            await Task.WhenAll(sensorTask, commandTask);
        }

        private static string ResolveBaseUrl(string[] args)
        {
            if (args.Length > 0 && !string.IsNullOrWhiteSpace(args[0]))
            {
                return args[0].Trim().TrimEnd('/');
            }

            string? envUrl = Environment.GetEnvironmentVariable("IOT_BACKEND_URL");
            if (!string.IsNullOrWhiteSpace(envUrl))
            {
                return envUrl.Trim().TrimEnd('/');
            }

            return "http://localhost:5119/api";
        }

        private static string ResolveDeviceId(string[] args)
        {
            if (args.Length > 1 && !string.IsNullOrWhiteSpace(args[1]))
            {
                return args[1].Trim();
            }

            string? envDevice = Environment.GetEnvironmentVariable("IOT_DEVICE_ID");
            if (!string.IsNullOrWhiteSpace(envDevice))
            {
                return envDevice.Trim();
            }

            return "ESP32_CLI_SIM_001";
        }

        private static void SignalImmediateTelemetry()
        {
            lock (LoopSignalLock)
            {
                telemetryDirty = true;
                delayCts?.Cancel();
            }
        }

        private static void WakeSensorLoop()
        {
            lock (LoopSignalLock)
            {
                delayCts?.Cancel();
            }
        }

        private static async Task RunSensorLoopAsync(CancellationToken ct)
        {
            while (!ct.IsCancellationRequested)
            {
                bool stepSim = true;
                lock (LoopSignalLock)
                {
                    if (telemetryDirty)
                    {
                        telemetryDirty = false;
                        stepSim = false;
                    }
                }

                await SendTelemetryAsync(stepSim, ct);

                CancellationToken sleepToken;
                lock (LoopSignalLock)
                {
                    if (telemetryDirty)
                    {
                        continue;
                    }

                    delayCts?.Dispose();
                    delayCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
                    sleepToken = delayCts.Token;
                }

                try
                {
                    await Task.Delay(Volatile.Read(ref sensorIntervalMs), sleepToken);
                }
                catch (OperationCanceledException) when (!ct.IsCancellationRequested)
                {
                    // Woken early for immediate state sync or interval change
                }
                catch (OperationCanceledException)
                {
                    break;
                }
            }
        }

        private static async Task SendTelemetryAsync(bool stepSimulation, CancellationToken ct)
        {
            try
            {
                bool ledSnapshot;
                bool pumpSnapshot;
                float tWater, tPh, tTds, tLevel, tDo, tAmbient, tHumidity, tMoisture;

                lock (StateLock)
                {
                    ledSnapshot = isLedOn;
                    pumpSnapshot = isPumpOn;

                    if (stepSimulation)
                    {
                        StepSensorSimulation(pumpSnapshot, ledSnapshot);
                    }

                    tWater = waterTemp;
                    tPh = ph;
                    tTds = tds;
                    tLevel = waterLevel;
                    tDo = dissolvedOxygen;
                    tAmbient = ambientTemp;
                    tHumidity = humidity;
                    tMoisture = moisture;
                }

                Console.WriteLine(
                    $"[SENSOR] Telemetry -> Temp: {tWater.ToString("F1", CultureInfo.InvariantCulture)}°C, " +
                    $"pH: {tPh.ToString("F2", CultureInfo.InvariantCulture)}, " +
                    $"TDS: {tTds.ToString("F0", CultureInfo.InvariantCulture)}ppm, " +
                    $"Level: {tLevel.ToString("F1", CultureInfo.InvariantCulture)}%, " +
                    $"DO: {tDo.ToString("F2", CultureInfo.InvariantCulture)}mg/L, " +
                    $"LED: {(ledSnapshot ? "ON" : "OFF")}, Pump: {(pumpSnapshot ? "ON" : "OFF")}");

                var formContent = new FormUrlEncodedContent(new[]
                {
                    new KeyValuePair<string, string>("device_id", deviceId),
                    new KeyValuePair<string, string>("sensor_value", tMoisture.ToString("F2", CultureInfo.InvariantCulture)),
                    new KeyValuePair<string, string>("temperature", tWater.ToString("F2", CultureInfo.InvariantCulture)),
                    new KeyValuePair<string, string>("ph", tPh.ToString("F2", CultureInfo.InvariantCulture)),
                    new KeyValuePair<string, string>("tds", tTds.ToString("F1", CultureInfo.InvariantCulture)),
                    new KeyValuePair<string, string>("water_level", tLevel.ToString("F2", CultureInfo.InvariantCulture)),
                    new KeyValuePair<string, string>("dissolved_oxygen", tDo.ToString("F2", CultureInfo.InvariantCulture)),
                    new KeyValuePair<string, string>("ambient_temp", tAmbient.ToString("F2", CultureInfo.InvariantCulture)),
                    new KeyValuePair<string, string>("humidity", tHumidity.ToString("F2", CultureInfo.InvariantCulture)),
                    new KeyValuePair<string, string>("led_state", ledSnapshot ? "on" : "off"),
                    new KeyValuePair<string, string>("pump_state", pumpSnapshot ? "on" : "off"),
                    new KeyValuePair<string, string>("active_sensors", ActiveSensors),
                    new KeyValuePair<string, string>("firmware_version", FirmwareVersion)
                });

                await HttpCycleLock.WaitAsync(ct);
                try
                {
                    using var response = await Client.PostAsync($"{baseUrl}/sensor-data", formContent, ct);
                    string body = await response.Content.ReadAsStringAsync(ct);

                    if (response.IsSuccessStatusCode)
                    {
                        if (telemetryOffline)
                        {
                            telemetryOffline = false;
                            Console.WriteLine("[INFO] Telemetry upload reconnected to backend.");
                        }

                        await ParseAndExecuteCommandsAsync(body, ct);
                    }
                    else
                    {
                        LogThrottledError(
                            ref lastTelemetryErrorLog,
                            ref telemetryOffline,
                            $"[WARN] Telemetry rejected ({(int)response.StatusCode} {response.StatusCode}): {body}");
                    }
                }
                finally
                {
                    HttpCycleLock.Release();
                }
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                // Graceful shutdown
            }
            catch (Exception ex)
            {
                LogThrottledError(
                    ref lastTelemetryErrorLog,
                    ref telemetryOffline,
                    $"[WARN] Telemetry upload failed ({ex.Message})");
            }
        }

        private static void StepSensorSimulation(bool pumpActive, bool ledActive)
        {
            // Smooth random-walk drift with gentle mean reversion + actuator coupling
            waterTemp = Clamp(waterTemp + RandomWalk(0.08f) + (22.5f - waterTemp) * 0.02f, 18.0f, 28.0f);
            ph = Clamp(ph + RandomWalk(0.03f) + (6.0f - ph) * 0.02f, 5.2f, 6.8f);
            tds = Clamp(tds + RandomWalk(8.0f) + (pumpActive ? 2.5f : -0.5f) + (980.0f - tds) * 0.01f, 650.0f, 1400.0f);

            float levelDelta = pumpActive ? -0.18f : 0.0f;
            waterLevel = Clamp(waterLevel + RandomWalk(0.10f) + levelDelta, 20.0f, 100.0f);
            if (waterLevel <= 22.0f)
            {
                // Simulate reservoir auto-top-off when critically low
                waterLevel = 88.0f;
            }

            float doDelta = pumpActive ? 0.05f : -0.01f;
            dissolvedOxygen = Clamp(dissolvedOxygen + RandomWalk(0.04f) + doDelta + (7.0f - dissolvedOxygen) * 0.02f, 4.5f, 9.5f);

            float ambientDelta = ledActive ? 0.03f : -0.02f;
            ambientTemp = Clamp(ambientTemp + RandomWalk(0.10f) + ambientDelta + (25.0f - ambientTemp) * 0.02f, 18.0f, 34.0f);

            float humidityDelta = ledActive ? -0.04f : 0.02f;
            humidity = Clamp(humidity + RandomWalk(0.25f) + humidityDelta + (60.0f - humidity) * 0.02f, 35.0f, 85.0f);

            float moistureDelta = pumpActive ? 0.45f : -0.08f;
            moisture = Clamp(moisture + RandomWalk(0.20f) + moistureDelta, 20.0f, 98.0f);
        }

        private static float RandomWalk(float maxHalfStep)
        {
            return (float)((Rng.NextDouble() * 2.0 - 1.0) * maxHalfStep);
        }

        private static float Clamp(float value, float min, float max)
        {
            return Math.Max(min, Math.Min(max, value));
        }

        private static async Task RunCommandPollingAsync(CancellationToken ct)
        {
            // Initial 1s stagger so GET polling avoids colliding with the 2s telemetry loop
            try
            {
                await Task.Delay(1000, ct);
            }
            catch (OperationCanceledException)
            {
                return;
            }

            while (!ct.IsCancellationRequested)
            {
                try
                {
                    await Task.Delay(100, ct);
                    await HttpCycleLock.WaitAsync(ct);
                    try
                    {
                        string encodedDeviceId = Uri.EscapeDataString(deviceId);
                        using var response = await Client.GetAsync($"{baseUrl}/commands?device_id={encodedDeviceId}", ct);

                        if (response.StatusCode == HttpStatusCode.NoContent)
                        {
                            if (pollingOffline)
                            {
                                pollingOffline = false;
                                Console.WriteLine("[INFO] Command polling reconnected to backend.");
                            }
                        }
                        else if (response.IsSuccessStatusCode)
                        {
                            if (pollingOffline)
                            {
                                pollingOffline = false;
                                Console.WriteLine("[INFO] Command polling reconnected to backend.");
                            }

                            var json = await response.Content.ReadAsStringAsync(ct);
                            await ParseAndExecuteCommandsAsync(json, ct);
                        }
                        else
                        {
                            LogThrottledError(
                                ref lastPollErrorLog,
                                ref pollingOffline,
                                $"[WARN] Command polling HTTP {(int)response.StatusCode} ({response.StatusCode})");
                        }
                    }
                    finally
                    {
                        HttpCycleLock.Release();
                    }
                }
                catch (OperationCanceledException) when (ct.IsCancellationRequested)
                {
                    break;
                }
                catch (Exception ex)
                {
                    LogThrottledError(
                        ref lastPollErrorLog,
                        ref pollingOffline,
                        $"[WARN] Command polling error ({ex.Message})");
                }

                try
                {
                    await Task.Delay(5000, ct);
                }
                catch (OperationCanceledException)
                {
                    break;
                }
            }
        }

        private static async Task ParseAndExecuteCommandsAsync(string json, CancellationToken ct)
        {
            if (string.IsNullOrWhiteSpace(json) || json.Trim() == "[]")
            {
                return;
            }

            List<DeviceCommandDto>? commands;
            try
            {
                commands = JsonSerializer.Deserialize<List<DeviceCommandDto>>(json, JsonOptions);
            }
            catch (JsonException ex)
            {
                Console.WriteLine($"[ERROR] Failed to parse command JSON: {ex.Message}");
                return;
            }

            if (commands == null || commands.Count == 0)
            {
                return;
            }

            foreach (var cmd in commands)
            {
                Console.WriteLine($"[COMMAND] Received ID {cmd.Id}: {cmd.CommandType} -> {cmd.CommandValue}");
                bool shouldBreakBatch = await ExecuteCommandAsync(cmd, ct);
                if (shouldBreakBatch)
                {
                    break;
                }
            }
        }

        private static void CancelActivePumpTimerLocked()
        {
            pumpTimerCts?.Cancel();
            pumpTimerCts?.Dispose();
            pumpTimerCts = null;
        }

        private static bool TryParseOnOff(string value, out bool state)
        {
            if (value.Equals("on", StringComparison.OrdinalIgnoreCase) || value == "1")
            {
                state = true;
                return true;
            }

            if (value.Equals("off", StringComparison.OrdinalIgnoreCase) || value == "0")
            {
                state = false;
                return true;
            }

            state = false;
            return false;
        }

        private static async Task<bool> ExecuteCommandAsync(DeviceCommandDto cmd, CancellationToken ct)
        {
            string status = "Executed";
            string resMsg = "OK";
            string type = (cmd.CommandType ?? string.Empty).Trim();
            string value = (cmd.CommandValue ?? string.Empty).Trim();

            try
            {
                if (type == "led")
                {
                    if (TryParseOnOff(value, out bool ledTarget))
                    {
                        lock (StateLock)
                        {
                            isLedOn = ledTarget;
                            GpioStates[StatusLedPin] = ledTarget;
                        }

                        Console.WriteLine($"[ACTION] 💡 LED turned {(ledTarget ? "ON" : "OFF")}");
                        SignalImmediateTelemetry();
                    }
                    else
                    {
                        status = "Failed";
                        resMsg = "Invalid LED state (expected on/off/1/0)";
                    }
                }
                else if (type == "pump")
                {
                    if (TryParseOnOff(value, out bool pumpTarget))
                    {
                        lock (StateLock)
                        {
                            CancelActivePumpTimerLocked();
                            isPumpOn = pumpTarget;
                            GpioStates[PumpRelayPin] = pumpTarget;
                        }

                        Console.WriteLine($"[ACTION] 💧 Pump turned {(pumpTarget ? "ON" : "OFF")}");
                        SignalImmediateTelemetry();
                    }
                    else
                    {
                        status = "Failed";
                        resMsg = "Invalid pump state (expected on/off/1/0)";
                    }
                }
                else if (type == "pump_duration")
                {
                    if (int.TryParse(value, NumberStyles.Integer, CultureInfo.InvariantCulture, out int seconds) &&
                        seconds >= 1 && seconds <= 300)
                    {
                        CancellationTokenSource timerCts;
                        lock (StateLock)
                        {
                            CancelActivePumpTimerLocked();
                            timerCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
                            pumpTimerCts = timerCts;
                            isPumpOn = true;
                            GpioStates[PumpRelayPin] = true;
                        }

                        resMsg = $"Watering started for {seconds}s";
                        Console.WriteLine($"[ACTION] 💧 Pump ON for {seconds} seconds");
                        SignalImmediateTelemetry();

                        var timerToken = timerCts.Token;
                        _ = Task.Run(async () =>
                        {
                            try
                            {
                                await Task.Delay(TimeSpan.FromSeconds(seconds), timerToken);
                                lock (StateLock)
                                {
                                    if (timerToken.IsCancellationRequested)
                                    {
                                        return;
                                    }

                                    isPumpOn = false;
                                    GpioStates[PumpRelayPin] = false;
                                    if (ReferenceEquals(pumpTimerCts, timerCts))
                                    {
                                        pumpTimerCts.Dispose();
                                        pumpTimerCts = null;
                                    }
                                }

                                Console.WriteLine($"[ACTION] 💧 Pump auto OFF after {seconds} seconds");
                                SignalImmediateTelemetry();
                            }
                            catch (OperationCanceledException)
                            {
                                // Cancelled safely by a newer pump/pump_duration/restart command
                            }
                        }, CancellationToken.None);
                    }
                    else
                    {
                        status = "Failed";
                        resMsg = "Duration out of bounds (1-300 seconds)";
                    }
                }
                else if (type == "sensor_interval")
                {
                    if (int.TryParse(value, NumberStyles.Integer, CultureInfo.InvariantCulture, out int newIntervalSec) &&
                        newIntervalSec >= 1 && newIntervalSec <= 3600)
                    {
                        Interlocked.Exchange(ref sensorIntervalMs, newIntervalSec * 1000);
                        resMsg = "Telemetry interval updated";
                        Console.WriteLine($"[SYSTEM] Telemetry interval updated to {newIntervalSec}s");
                        WakeSensorLoop();
                    }
                    else
                    {
                        status = "Failed";
                        resMsg = "Interval out of bounds (1-3600 seconds)";
                    }
                }
                else if (type == "restart")
                {
                    lock (StateLock)
                    {
                        CancelActivePumpTimerLocked();
                        isPumpOn = false;
                        GpioStates[PumpRelayPin] = false;
                    }

                    Console.WriteLine("[SYSTEM] Reboot command received. Pump stopped; simulating reboot...");
                    await ConfirmCommandAsync(cmd.Id, "Executed", "Device rebooting", ct);
                    await Task.Delay(1500, ct);
                    SignalImmediateTelemetry();
                    return true;
                }
                else if (type == "gpio_write")
                {
                    string[] parts = value.Split(':', StringSplitOptions.TrimEntries);
                    if (parts.Length != 2 ||
                        !int.TryParse(parts[0], NumberStyles.Integer, CultureInfo.InvariantCulture, out int pin) ||
                        !SafeOutputGpios.Contains(pin))
                    {
                        status = "Failed";
                        resMsg = "Invalid or unsafe GPIO pin (expected pin:state)";
                    }
                    else if (!TryParseGpioLevel(parts[1], out bool high))
                    {
                        status = "Failed";
                        resMsg = "Invalid GPIO state (use 0 or 1)";
                    }
                    else
                    {
                        lock (StateLock)
                        {
                            GpioStates[pin] = high;
                            if (pin == StatusLedPin)
                            {
                                isLedOn = high;
                            }
                            else if (pin == PumpRelayPin)
                            {
                                CancelActivePumpTimerLocked();
                                isPumpOn = high;
                            }
                        }

                        resMsg = $"GPIO {pin} set to {(high ? "HIGH" : "LOW")}";
                        Console.WriteLine($"[GPIO] {resMsg}");
                        if (pin == StatusLedPin || pin == PumpRelayPin)
                        {
                            SignalImmediateTelemetry();
                        }
                    }
                }
                else
                {
                    Console.WriteLine($"[WARNING] Unknown command type: {type}");
                    status = "Failed";
                    resMsg = "Unknown command";
                }
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                return false;
            }
            catch (Exception ex)
            {
                status = "Failed";
                resMsg = ex.Message;
            }

            await ConfirmCommandAsync(cmd.Id, status, resMsg, ct);
            return false;
        }

        private static bool TryParseGpioLevel(string stateStr, out bool high)
        {
            if (stateStr == "1" ||
                stateStr.Equals("on", StringComparison.OrdinalIgnoreCase) ||
                stateStr.Equals("high", StringComparison.OrdinalIgnoreCase))
            {
                high = true;
                return true;
            }

            if (stateStr == "0" ||
                stateStr.Equals("off", StringComparison.OrdinalIgnoreCase) ||
                stateStr.Equals("low", StringComparison.OrdinalIgnoreCase))
            {
                high = false;
                return true;
            }

            high = false;
            return false;
        }

        private static async Task ConfirmCommandAsync(int commandId, string status, string responseMsg, CancellationToken ct)
        {
            try
            {
                var formContent = new FormUrlEncodedContent(new[]
                {
                    new KeyValuePair<string, string>("device_id", deviceId),
                    new KeyValuePair<string, string>("command_id", commandId.ToString(CultureInfo.InvariantCulture)),
                    new KeyValuePair<string, string>("status", status),
                    new KeyValuePair<string, string>("response", responseMsg)
                });

                using var response = await Client.PostAsync($"{baseUrl}/command-confirmation", formContent, ct);
                Console.WriteLine($"[CONFIRM] Command {commandId} confirmed as {status} (HTTP {(int)response.StatusCode})");
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                // Ignore during shutdown
            }
            catch (Exception ex)
            {
                Console.WriteLine($"[ERROR] Failed to confirm command {commandId}: {ex.Message}");
            }
        }

        private static void LogThrottledError(ref DateTime lastLogUtc, ref bool offlineFlag, string message)
        {
            DateTime now = DateTime.UtcNow;
            if (!offlineFlag || (now - lastLogUtc).TotalSeconds >= 30)
            {
                offlineFlag = true;
                lastLogUtc = now;
                Console.WriteLine(message);
            }
        }
    }

    public class DeviceCommandDto
    {
        [JsonPropertyName("id")]
        public int Id { get; set; }

        [JsonPropertyName("commandType")]
        public string CommandType { get; set; } = string.Empty;

        [JsonPropertyName("commandValue")]
        public string CommandValue { get; set; } = string.Empty;
    }
}
