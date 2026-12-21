import Fastify from "fastify";
import cors from "@fastify/cors";
import { serializerCompiler, validatorCompiler } from "fastify-type-provider-zod";
import { apiEnvSchema } from "@twiggy/shared";

export function buildServer() {
  const env = apiEnvSchema.parse(process.env);
  const app = Fastify({
    logger: { level: env.LOG_LEVEL },
  });

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  app.register(cors, {
    origin: env.CORS_ORIGIN,
    credentials: true,
  });

  app.get("/health", async () => ({
    status: "ok",
    service: "twiggy-api",
    phase: 1,
    timestamp: new Date().toISOString(),
  }));

  return { app, env };
}

const isMain = process.argv[1]?.endsWith("server.js") || process.argv[1]?.endsWith("server.ts");
if (isMain) {
  const { app, env } = buildServer();
  app
    .listen({ port: env.API_PORT, host: env.API_HOST })
    .then((address) => {
      app.log.info(`Twiggy API listening at ${address}`);
    })
    .catch((err) => {
      app.log.error(err);
      process.exit(1);
    });
}
