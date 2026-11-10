function req(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback;
  if (v === undefined || v === "") throw new Error(`missing env ${name}`);
  return v;
}

const baseUrl = process.env.BASE_URL ?? "http://localhost:5183";

export const config = {
  databaseUrl: req("DATABASE_URL", "postgresql://parsec:parsec@127.0.0.1:5435/parsec"),
  port: Number(process.env.PORT ?? 8795),
  baseUrl,
  secure: baseUrl.startsWith("https://"),
  /** KEK for TOTP secrets: 32 random bytes, base64. */
  secretKey: req("PARSEC_SECRET_KEY", process.env.NODE_ENV === "production" ? undefined : "ZGV2LW9ubHktc2VjcmV0LWtleS1ub3QtZm9yLXByb2Q="),
  pepper: req("AUTH_PEPPER", process.env.NODE_ENV === "production" ? undefined : "dev-only-pepper"),
  /** Where the source files live: STLs, Print Order.md, the booklet, print_order_thumbs. Read-only. */
  filesDir: process.env.FILES_DIR ?? `${process.env.HOME}/Documents/3D_Models/06_Brick_Millennium_Falcon_Set`,
  /** Writable: renders, plate 3MF cache, photos. */
  dataDir: process.env.DATA_DIR ?? "./tmp/data",
  d3auth: {
    issuer: process.env.D3AUTH_ISSUER || undefined,
    clientId: process.env.D3AUTH_CLIENT_ID || undefined,
    clientSecret: process.env.D3AUTH_CLIENT_SECRET || undefined,
  },
};

export const oidcConfigured = Boolean(config.d3auth.issuer && config.d3auth.clientId && config.d3auth.clientSecret);
