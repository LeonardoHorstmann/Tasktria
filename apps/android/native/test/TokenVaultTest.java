// SPDX-License-Identifier: GPL-3.0-only
package org.tasktria.preview;

import android.content.Context;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.util.UUID;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

@RunWith(AndroidJUnit4.class)
public class TokenVaultTest {
    @Test
    public void tokensSurviveNewVaultAndAreIsolatedByProfile() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        String firstProfile = "42:" + UUID.randomUUID();
        String otherProfile = "42:" + UUID.randomUUID();
        TokenVault original = new TokenVault(context);
        try {
            assertNull(original.read(firstProfile));
            original.save(firstProfile, "synthetic-token-a");
            original.save(otherProfile, "synthetic-token-b");
            TokenVault reloaded = new TokenVault(context);
            assertEquals("synthetic-token-a", reloaded.read(firstProfile));
            assertEquals("synthetic-token-b", reloaded.read(otherProfile));
            reloaded.save(firstProfile, "synthetic-token-c");
            assertEquals("synthetic-token-c", original.read(firstProfile));
            reloaded.forget(firstProfile);
            assertNull(original.read(firstProfile));
            assertEquals("synthetic-token-b", original.read(otherProfile));
        } finally {
            original.forget(firstProfile);
            original.forget(otherProfile);
        }
    }
}
