import { defineEveryApp } from "@every-app/sdk";

export default defineEveryApp({
  id: "caption-workbench",
  name: "Caption Workbench",
  description:
    "Convert, retime, clean and merge subtitle files, and re-encode text files as UTF-8.",
  icon: "/icon.svg",
  access: "everyone",
  resources: {
    d1: ["DB"],
    r2: ["files"],
  },
});
