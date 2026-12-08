using System.Security.Cryptography;
using System.Text;

namespace IoTBackend.Services
{
    public interface IDeviceAuthenticator
    {
        bool IsAuthorized(string deviceId, string? presentedKey);
    }

    // Config: DeviceAuth:Required (default false so existing firmware keeps working),
    // DeviceAuth:Keys:{deviceId} per-device keys, DeviceAuth:SharedKey fallback.
    public class DeviceAuthenticator : IDeviceAuthenticator
    {
        public const string HeaderName = "X-Device-Key";
        private readonly bool _required;
        private readonly IConfiguration _config;

        public DeviceAuthenticator(IConfiguration config)
        {
            _config = config;
            _required = config.GetValue("DeviceAuth:Required", false);
        }

        public bool IsAuthorized(string deviceId, string? presentedKey)
        {
            if (!_required) return true;
            if (string.IsNullOrEmpty(presentedKey)) return false;

            var expected = _config[$"DeviceAuth:Keys:{deviceId}"];
            if (string.IsNullOrEmpty(expected)) expected = _config["DeviceAuth:SharedKey"];
            if (string.IsNullOrEmpty(expected)) return false;

            return CryptographicOperations.FixedTimeEquals(
                SHA256.HashData(Encoding.UTF8.GetBytes(presentedKey)),
                SHA256.HashData(Encoding.UTF8.GetBytes(expected)));
        }
    }
}
