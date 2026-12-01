import { useEffect, useState } from "react";
import { Navigate, useParams } from "react-router-dom";
import NotFound from "./NotFound.tsx";

/**
 * The campaign page now lives in the HPC dashboard (/HPC-dashboard, admins only). An old link /campaign/<token>/ whose token's SHA-256
 * matches this hash redirects there; any other token renders the 404 page. Neither the repo nor the bundle holds the token itself.
 * Plain /campaign answers 404 from functions/campaign/index.ts.
 */
const TOKEN_SHA256 = "cfd2dc00daaad95e22d441b11361736de224688774db73bf6fcb3785ec1c6125";

async function sha256Hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const CampaignGate = () => {
  const { token = "" } = useParams();
  const [ok, setOk] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    sha256Hex(token)
      .then((h) => live && setOk(h === TOKEN_SHA256))
      .catch(() => live && setOk(false));
    return () => {
      live = false;
    };
  }, [token]);
  if (ok === null) return null;
  return ok ? <Navigate to="/HPC-dashboard" replace /> : <NotFound />;
};

export default CampaignGate;
