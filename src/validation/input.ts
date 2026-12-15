export const textWithoutNull = /^[^\u0000]*$/;
export const nullCharacterError = { message: '$property must not contain a null character' };

export const trimText = ({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value;
