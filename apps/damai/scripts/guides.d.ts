// Bun embeds the help text in the packaged CLI via the text import attribute.
declare module "*/GUIDES.md" {
  const help: string;
  export default help;
}
