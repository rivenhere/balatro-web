export class DomainError extends Error {
  constructor(code, message, status = 400, details = null) {
    super(message);
    this.name = 'DomainError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export class ValidationError extends DomainError {
  constructor(message = 'invalid request', code = 'invalid request') {
    super(code, message, 400);
    this.name = 'ValidationError';
  }
}

export class UnauthorizedError extends DomainError {
  constructor(message = 'unauthorized', code = 'unauthorized') {
    super(code, message, 401);
    this.name = 'UnauthorizedError';
  }
}

export class ConflictError extends DomainError {
  constructor(message = 'conflict', code = 'conflict', details = null) {
    super(code, message, 409, details);
    this.name = 'ConflictError';
  }
}

export class NotFoundError extends DomainError {
  constructor(message = 'not found') {
    super('not found', message, 404);
    this.name = 'NotFoundError';
  }
}
