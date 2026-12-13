/**
 * POST /api/cells/authors — look up authors for studies that have none yet (functions/_shared/cells/authors.ts): at most 200 papers
 * and 30 GEO series a call. Writes only missing rows, so once every study has its authors a call writes nothing.
 */
import type { AppEnv } from "../../_shared/env";
import { fillAuthors } from "../../_shared/cells/authors";
import { errorResponse, json } from "../../_shared/cells/http";

export const onRequestPost: PagesFunction<AppEnv> = async ({ env }) => {
  try {
    return json(200, await fillAuthors(env.DB, 200, 30));
  } catch (e) {
    return errorResponse(e, "authors");
  }
};
