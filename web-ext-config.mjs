// Settings for Mozilla's web-ext tool (lint/build): only the add-on itself goes into the package.
export default {
  ignoreFiles: ["README.md", "DATENSCHUTZ.md", "docs", "docs/**", "tests", "tests/**", "dist", "dist/**", "web-ext-config.mjs"],
  artifactsDir: "dist",
  build: { overwriteDest: true, filename: "flixratings-{version}.zip" },
};
