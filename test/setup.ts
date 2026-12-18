import { rmSync } from "node:fs";

// Each test file recreates the database, so project ids start again at 1: an earlier file's (or run's) project folder
// with the same id would count against a new project's storage. Every file starts with no project folders.
rmSync(process.env.PROJECTS_DIR ?? "./tmp/test-projects", { recursive: true, force: true });
