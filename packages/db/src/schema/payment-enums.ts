import { pgEnum } from 'drizzle-orm/pg-core';

export const paymentDirectionEnum = pgEnum('payment_direction', ['in', 'out']);
