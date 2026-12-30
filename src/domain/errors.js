/** Generic domain error: thrown when input violates business rules and translated to 400 by the HTTP adapter. */
export class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ValidationError';
  }
}
