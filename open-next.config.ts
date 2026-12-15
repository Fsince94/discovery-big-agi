import { defineCloudflareConfig } from '@opennextjs/cloudflare';

// Stateless $0 target: default incremental cache / tag cache / queue are no-op dummies,
// so no R2 bucket, D1 database or Durable Object binding is required on Cloudflare Workers.
export default defineCloudflareConfig({});
