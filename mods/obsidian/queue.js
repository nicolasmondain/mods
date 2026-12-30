// Reads of the vault: one at a time. No DOM here, so that tests can run it.

/**
 * Runs `read` once at a time, and once more if it was asked meanwhile, with all that was asked then.
 * @param {(asked: object) => Promise<void>} read
 */
export function oneAtATime(read) {
  let wanted;
  let isReading = false;
  return async asked => {
    wanted = {...wanted, ...asked};
    if (isReading) return;
    isReading = true;
    try {
      while (wanted) {
        const next = wanted;
        wanted = undefined;
        await read(next);
      }
    } finally {
      isReading = false;
    }
  };
}
