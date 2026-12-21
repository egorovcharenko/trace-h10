package dev.trace.h10;

final class Samples {

  static int u16(byte[] packet, int offset) {
    return (packet[offset] & 255) | ((packet[offset + 1] & 255) << 8);
  }

  // Uncompressed PMD type 0 contains signed little-endian 24-bit microvolts.
  static int ecg(byte[] packet, int offset) {
    return u16(packet, offset) | (packet[offset + 2] << 16);
  }

  // Bluetooth Heart Rate Measurement expresses RR in 1/1024 seconds.
  static long rrMillis(byte[] packet, int offset) {
    return Math.round((u16(packet, offset) * 1000.0) / 1024);
  }
}
