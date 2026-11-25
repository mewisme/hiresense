import {
  registerDecorator,
  type ValidationArguments,
  type ValidationOptions,
} from 'class-validator';

export const PUBLIC_ID_PATTERN = /^[A-Za-z0-9_-]{12}$/;

export function isPublicId(value: unknown): value is string {
  return typeof value === 'string' && PUBLIC_ID_PATTERN.test(value);
}

export function IsPublicId(
  validationOptions?: ValidationOptions | 'each',
): PropertyDecorator {
  const options: ValidationOptions | undefined =
    validationOptions === 'each' ? { each: true } : validationOptions;
  return (target, propertyKey) => {
    registerDecorator({
      name: 'isPublicId',
      target: target.constructor,
      propertyName: propertyKey.toString(),
      options,
      validator: {
        validate(value: unknown): boolean {
          return isPublicId(value);
        },
        defaultMessage(args: ValidationArguments): string {
          return `${args.property} must be a valid public ID`;
        },
      },
    });
  };
}
