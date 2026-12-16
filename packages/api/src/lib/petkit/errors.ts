// Ported from pypetkitapi/exceptions.py

export class PetKitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PetKitError';
  }
}

export class PetKitAuthenticationError extends PetKitError {
  constructor(message: string) {
    super(message);
    this.name = 'PetKitAuthenticationError';
  }
}

export class PetKitAuthenticationUnregisteredEmailError extends PetKitAuthenticationError {
  constructor() {
    super('Email is not registered with PetKit');
    this.name = 'PetKitAuthenticationUnregisteredEmailError';
  }
}

export class PetKitSessionError extends PetKitError {
  constructor(message: string) {
    super(message);
    this.name = 'PetKitSessionError';
  }
}

export class PetKitSessionExpiredError extends PetKitSessionError {
  constructor(message: string) {
    super(message);
    this.name = 'PetKitSessionExpiredError';
  }
}

export class PetKitRegionalServerNotFoundError extends PetKitError {
  readonly region: string;

  constructor(region: string) {
    super(`No PetKit regional server found for region: ${region}`);
    this.name = 'PetKitRegionalServerNotFoundError';
    this.region = region;
  }
}

/** The cloud's code 703: it no longer knows the device a request named. */
export class PetKitDeviceNotFoundError extends PetKitError {
  constructor(message: string) {
    super(message);
    this.name = 'PetKitDeviceNotFoundError';
  }
}

export class PetKitInvalidHttpResponseError extends PetKitError {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'PetKitInvalidHttpResponseError';
    this.status = status;
  }
}

export class PetKitInvalidResponseFormatError extends PetKitError {
  constructor(message: string) {
    super(message);
    this.name = 'PetKitInvalidResponseFormatError';
  }
}

export class PetKitServerBusyError extends PetKitError {
  constructor(message: string) {
    super(message);
    this.name = 'PetKitServerBusyError';
  }
}

export class PetKitTimeoutError extends PetKitError {
  constructor(message: string) {
    super(message);
    this.name = 'PetKitTimeoutError';
  }
}

export class PetKitConnectionError extends PetKitError {
  constructor(message: string) {
    super(message);
    this.name = 'PetKitConnectionError';
  }
}
