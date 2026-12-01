/** An error with the answer's HTTP status. In its own file so rules that also
 * run inside MAVIN for Windows (offline) need nothing else of the server. */
export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
