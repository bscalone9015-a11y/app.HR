export const dirname = (p: string) => p.replace(/\/[^/]*$/, '') || '.';
export const join = (...p: string[]) => p.join('/');
export const resolve = (p: string) => p;
