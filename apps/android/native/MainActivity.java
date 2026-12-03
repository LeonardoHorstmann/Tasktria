// SPDX-License-Identifier: GPL-3.0-only
package org.tasktria.preview;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public final class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(TasktriaCredentialsPlugin.class);
        registerPlugin(TasktriaRemindersPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
