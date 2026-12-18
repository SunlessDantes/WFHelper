/** Reads hits and status independently, so one failed call keeps the other's data.
 *  A null field means that read failed and the caller keeps what it has. */
export async function readLiveAlertState<H, S>(
  readHits: () => Promise<H>,
  readStatus: () => Promise<S>,
): Promise<{ hits: H | null; status: S | null }> {
  const [hitsResult, statusResult] = await Promise.allSettled([readHits(), readStatus()]);
  return {
    hits: hitsResult.status === "fulfilled" ? hitsResult.value : null,
    status: statusResult.status === "fulfilled" ? statusResult.value : null,
  };
}
