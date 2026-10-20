import type { ConfirmChannel } from "amqplib";
import type { AppConfig } from "../config/env.js";

export async function assertRabbitTopology(channel: ConfirmChannel, config: AppConfig): Promise<void> {
  await channel.assertExchange(config.exchange, "direct", { durable: true });
  await channel.assertQueue(config.mainQueue, { durable: true });
  await channel.bindQueue(config.mainQueue, config.exchange, config.requestedRoutingKey);

  await channel.assertQueue(config.retryQueue, {
    durable: true,
    arguments: {
      "x-message-ttl": config.retryDelayMs,
      "x-dead-letter-exchange": config.exchange,
      "x-dead-letter-routing-key": config.requestedRoutingKey
    }
  });
  await channel.bindQueue(config.retryQueue, config.exchange, config.retryRoutingKey);

  await channel.assertQueue(config.deadLetterQueue, { durable: true });
  await channel.bindQueue(config.deadLetterQueue, config.exchange, config.deadRoutingKey);
}
