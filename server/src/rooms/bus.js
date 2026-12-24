import { randomUUID } from 'node:crypto';
import { createClient } from 'redis';

const CHANNEL = 'collab:rooms';

/**
 * Tells the other servers what happened here. Messages may get lost: the database holds the truth and
 * every server checks it now and then, so a lost message only means a short delay.
 */
export class Bus {
  constructor() {
    this.id = randomUUID();
    this.listener = () => {};
  }

  async connect(url) {
    if (!url) return;
    this.publisher = createClient({ url });
    this.subscriber = this.publisher.duplicate();
    for (const client of [this.publisher, this.subscriber]) client.on('error', (e) => console.error('Redis:', e.message));
    await Promise.all([this.publisher.connect(), this.subscriber.connect()]);
    await this.subscriber.subscribe(CHANNEL, (raw) => {
      const message = JSON.parse(raw);
      if (message.from !== this.id) this.listener(message);
    });
  }

  send(message) {
    if (!this.publisher?.isReady) return;
    this.publisher.publish(CHANNEL, JSON.stringify({ ...message, from: this.id })).catch(() => {});
  }

  async close() {
    await Promise.allSettled([this.publisher?.quit(), this.subscriber?.quit()]);
  }
}
