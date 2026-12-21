package dev.trace.h10;

import static org.junit.Assert.*;

import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.util.zip.GZIPInputStream;
import org.junit.Test;

public class PendingTest {

  @Test
  public void compressedPayloadSurvivesRetry() throws Exception {
    Pending q = new Pending();
    String sample = "{\"ECG\":\"synthetic μV\"}";
    Pending.Batch batch = new Pending.Batch(42, sample);
    assertFalse(q.offer(batch));
    for (int i = 0; i < 2; i++) {
      assertSame(batch, q.peek());
      try (
        GZIPInputStream zip = new GZIPInputStream(
          new ByteArrayInputStream(q.peek().gzip)
        )
      ) {
        assertArrayEquals(
          sample.getBytes(StandardCharsets.UTF_8),
          zip.readAllBytes()
        );
      }
    }
    q.acknowledge(batch);
    assertTrue(q.isEmpty());
  }

  @Test
  public void oldestEvictedAndLateAckCannotDropNextBatch() throws Exception {
    Pending q = new Pending();
    for (int i = 0; i < 100; i++) assertFalse(
      q.offer(new Pending.Batch(i, "{}"))
    );
    Pending.Batch first = q.peek();
    assertTrue(q.offer(new Pending.Batch(100, "{}")));
    q.acknowledge(first);
    assertEquals(100, q.size());
    for (int i = 1; i <= 100; i++) {
      assertEquals(i, q.peek().end);
      q.acknowledge(q.peek());
    }
    assertTrue(q.isEmpty());
  }
}
