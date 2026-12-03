import { OrchestrationError } from '../orchestration-error'

/** A call to a paired server that failed before its request left this OCC. */
export class UnsentRequestError extends OrchestrationError {}
