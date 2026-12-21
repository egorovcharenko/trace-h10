package dev.trace.h10;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.ArrayDeque;
import java.util.zip.GZIPOutputStream;

final class Pending {

  static final int LIMIT = 100;

  static final class Batch {

    final long end;
    final byte[] gzip;

    Batch(long end, String json) throws IOException {
      this.end = end;
      ByteArrayOutputStream out = new ByteArrayOutputStream();
      try (GZIPOutputStream zip = new GZIPOutputStream(out)) {
        zip.write(json.getBytes("UTF-8"));
      }
      gzip = out.toByteArray();
    }
  }

  // Owned by the service handler. Only immutable batches cross to the HTTP thread.
  private final ArrayDeque<Batch> items = new ArrayDeque<>();

  boolean offer(Batch b) {
    boolean full = items.size() >= LIMIT;
    if (full) items.removeFirst();
    items.addLast(b);
    return full;
  }

  void acknowledge(Batch b) {
    if (items.peekFirst() == b) items.removeFirst();
  }

  Batch peek() {
    return items.peekFirst();
  }

  boolean isEmpty() {
    return items.isEmpty();
  }

  int size() {
    return items.size();
  }
}
