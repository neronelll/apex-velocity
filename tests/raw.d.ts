/** Vite imports a file as text with the `?raw` suffix (used by source checks). */
declare module '*?raw' {
  const content: string;
  export default content;
}
