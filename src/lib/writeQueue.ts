const tails = new Map<string, Promise<void>>();

export function enqueueSerialWrite<T>(key: string, run: () => Promise<T>): Promise<T> {
  const previous = tails.get(key) ?? Promise.resolve();
  const result = previous.then(run, run);
  const tail = result.then(() => undefined, () => undefined);
  tails.set(key, tail);
  void tail.then(() => {
    if (tails.get(key) === tail) tails.delete(key);
  });
  return result;
}

export async function flushSerialWrites(): Promise<void> {
  while (tails.size > 0) {
    await Promise.all([...tails.values()]);
  }
}

export function serialWriteCount(): number {
  return tails.size;
}
