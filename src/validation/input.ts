export const textWithoutNull = /^[^\u0000]*$/;
export const nullCharacterError = (field: string) => ({ message: `Удалите недопустимый символ из поля «${field}».` });

export const trimText = ({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value;
