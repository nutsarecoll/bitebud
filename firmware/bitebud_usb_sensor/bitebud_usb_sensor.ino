/*
  BiteBud pressure sensor prototype firmware: USB serial version

  Board: Arduino Nano ESP32
  Sensor: Tekscan FlexiForce A201 through the BiteBud voltage-divider circuit on A0

  Same sampling and smoothing as bitebud_esp32_sensor (20 Hz read, EMA 0.22,
  10 Hz output) so the saved dashboard calibration still applies, but readings
  go over the USB cable instead of Wi-Fi. No secrets.h or network required.

  On the laptop, `npm run dev` starts scripts/serial-bridge.js, which forwards
  each JSON line to the local dashboard at /api/readings.
  Bench testing only.
*/

const char* DEVICE_ID = "bitebud-proto-01";
const char* SENSOR_ID = "front";

const int SENSOR_PIN = A0;
const int LED_PIN = LED_BUILTIN;

const unsigned long SAMPLE_INTERVAL_MS = 50;   // 20 Hz
const unsigned long SEND_INTERVAL_MS = 100;    // 10 Hz
const float SMOOTHING_ALPHA = 0.22;

float smoothedRaw = 0;
unsigned long lastSampleAt = 0;
unsigned long lastSendAt = 0;

void setup() {
  Serial.begin(115200);
  pinMode(LED_PIN, OUTPUT);
  analogReadResolution(12);
}

void loop() {
  unsigned long now = millis();

  if (now - lastSampleAt >= SAMPLE_INTERVAL_MS) {
    lastSampleAt = now;
    int raw = analogRead(SENSOR_PIN);
    if (smoothedRaw == 0) {
      smoothedRaw = raw;
    } else {
      smoothedRaw = (SMOOTHING_ALPHA * raw) + ((1.0 - SMOOTHING_ALPHA) * smoothedRaw);
    }
    digitalWrite(LED_PIN, smoothedRaw > 740 ? HIGH : LOW);
  }

  if (now - lastSendAt >= SEND_INTERVAL_MS) {
    lastSendAt = now;
    int raw = (int)smoothedRaw;
    float voltage = (raw / 4095.0) * 3.3;
    Serial.print("{\"deviceId\":\"");
    Serial.print(DEVICE_ID);
    Serial.print("\",\"sensorId\":\"");
    Serial.print(SENSOR_ID);
    Serial.print("\",\"raw\":");
    Serial.print(raw);
    Serial.print(",\"voltage\":");
    Serial.print(voltage, 3);
    Serial.print(",\"uptimeMs\":");
    Serial.print(now);
    Serial.println("}");
  }
}
