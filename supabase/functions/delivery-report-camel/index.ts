import { deliveryHandler } from './handler.mjs';

Deno.serve(deliveryHandler({getEnv: (key: string) => Deno.env.get(key)}));
