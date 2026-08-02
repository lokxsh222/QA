/**
 * Check demo project sessions status
 * Run: npx tsx scripts/check-demo-sessions.ts
 */

import { db } from '../src/core/db';
import { demoProjectSessions } from '@shared/schema';
import { sql } from 'drizzle-orm';

async function checkSessions() {
  console.log('📊 Demo Project Sessions Status\n');

  try {
    if (!db) {
      throw new Error('Database not available');
    }

    const sessions = await db
      .select({
        sessionId: demoProjectSessions.sessionId,
        userId: demoProjectSessions.userId,
        createdAt: demoProjectSessions.createdAt,
        expiresAt: demoProjectSessions.expiresAt,
        isActive: demoProjectSessions.isActive,
        timeUntilExpiry: sql<string>`EXTRACT(EPOCH FROM (expires_at - NOW()))`.as('seconds_until_expiry'),
      })
      .from(demoProjectSessions)
      .orderBy(demoProjectSessions.createdAt);

    if (sessions.length === 0) {
      console.log('❌ No demo sessions found\n');
      process.exit(0);
    }

    console.log(`Found ${sessions.length} session(s):\n`);

    sessions.forEach((session, idx) => {
      const secondsLeft = parseFloat(session.timeUntilExpiry || '0');
      const minutesLeft = Math.floor(secondsLeft / 60);
      const secsLeft = Math.floor(secondsLeft % 60);
      const expired = secondsLeft <= 0;
      const activeText = session.isActive === 1 ? '✅ Active' : '❌ Inactive';
      
      console.log(`${idx + 1}. Session ${session.sessionId}`);
      console.log(`   User: ${session.userId}`);
      console.log(`   Status: ${activeText}`);
      console.log(`   Created: ${session.createdAt}`);
      console.log(`   Expires: ${session.expiresAt}`);
      
      if (expired) {
        console.log(`   ⏰ EXPIRED (${Math.abs(minutesLeft)}m ${Math.abs(secsLeft)}s ago)`);
      } else if (secondsLeft < 60) {
        console.log(`   ⏰ Expires in ${secsLeft} seconds`);
      } else {
        console.log(`   ⏰ Expires in ${minutesLeft}m ${secsLeft}s`);
      }
      console.log('');
    });

    console.log('💡 Tip: Expired sessions will be cleaned up when user visits /api/demo-projects\n');

  } catch (error) {
    console.error('❌ Error checking sessions:', error);
    process.exit(1);
  }

  process.exit(0);
}

checkSessions();
