import { writeFileSync } from "node:fs";
import { css } from "../dist/core/index.js";
writeFileSync(new URL("../dist/style.css", import.meta.url), css("pulse"));
