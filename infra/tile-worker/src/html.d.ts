// HTML files imported as text modules (wrangler `rules` type "Text", see wrangler.toml).
declare module "*.html" {
  const content: string;
  export default content;
}
