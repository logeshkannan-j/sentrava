/** The worker status a finished registration waits in until someone checks the ID and accepts or rejects it. */
export const AWAITING_CHECK = 'Pending verification'

/**
 * A tap on a waiting worker anywhere (dashboard, notifications, the record) asks the ID cards page to open that
 * worker's check. The page reads it once.
 */
const REVIEW_REQUEST_KEY = 'sentrava.idCards.review'

/** Sent when a check is asked for while the ID cards page is already open. */
export const WORKER_REVIEW_EVENT = 'santra:worker-review'

export function requestWorkerReview(workerId: string) {
  try { sessionStorage.setItem(REVIEW_REQUEST_KEY, workerId) } catch { /* storage blocked: the page still opens */ }
  // Let the page pick it up once the current tap has finished (and any sheet has closed).
  setTimeout(() => window.dispatchEvent(new CustomEvent(WORKER_REVIEW_EVENT)), 0)
}

export function takeWorkerReviewRequest(): string | null {
  try {
    const id = sessionStorage.getItem(REVIEW_REQUEST_KEY)
    sessionStorage.removeItem(REVIEW_REQUEST_KEY)
    return id
  } catch { return null }
}

/** Whether the registration already recorded the induction as done, so accepting can clear the worker for site. */
export function inductionDone(worker: { meta?: Record<string, unknown> }): boolean {
  const induction = worker.meta?.induction as Record<string, unknown> | undefined
  return Boolean(induction && typeof induction.completedOn === 'string' && induction.completedOn.trim()) && induction?.briefingAcknowledged === true
}
