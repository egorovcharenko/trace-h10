package dev.trace.h10;

import static org.junit.Assert.*;

import org.junit.Test;

public class ProtocolTest {

  @Test
  public void signedSamples() {
    assertEquals(-1, Samples.ecg(new byte[] { -1, -1, -1 }, 0));
    assertEquals(-8388608, Samples.ecg(new byte[] { 0, 0, -128 }, 0));
    assertEquals(8388607, Samples.ecg(new byte[] { 0, -1, -1, 127 }, 1));
    assertEquals(-300, (short) Samples.u16(new byte[] { -44, -2 }, 0));
  }

  @Test
  public void rrUnits() {
    assertEquals(750, Samples.rrMillis(new byte[] { 0, 3 }, 0));
    assertEquals(1000, Samples.rrMillis(new byte[] { 0, 4 }, 0));
  }

  @Test
  public void requireHttpsOrigin() {
    assertEquals("https://example.org", Config.origin("https://example.org/"));
    for (String bad : new String[] {
      "http://example.org",
      "https://user@example.org",
      "https://example.org/path",
      "https://example.org?data=1",
      "https://example.org/#fragment",
    })
      assertThrows(IllegalArgumentException.class, () -> Config.origin(bad));
  }
}
