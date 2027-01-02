/**
 * `read` on every item, a few at a time, the answers in the order of the items. For reads of the keychain that a command
 * needs of every entry of a folder or an account: all at once, a thousand entries would ask it for ten thousand values.
 */
export async function someAtATime<T, R>(items: readonly T[], read: (item: T) => Promise<R>): Promise<readonly R[]> {
  const answers = new Array<R>(items.length);
  const rest = items.entries(); // shared: each reader takes the next one
  const reader = async (): Promise<void> => {
    for (const [at, item] of rest) {
      answers[at] = await read(item);
    }
  };
  await Promise.all(Array.from({ length: AT_A_TIME }, reader));
  return answers;
}

const AT_A_TIME = 16;
