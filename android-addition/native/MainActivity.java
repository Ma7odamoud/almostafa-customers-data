package com.almostafa.tailoring;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(LoopbackOAuthPlugin.class);
        registerPlugin(CloudSqlPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
