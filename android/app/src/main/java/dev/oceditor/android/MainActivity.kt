package dev.oceditor.android

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.viewModels
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import dev.oceditor.android.ui.Entities
import dev.oceditor.android.ui.OcEditorTheme
import dev.oceditor.android.ui.WorkspaceScreen
import dev.oceditor.android.ui.WorkspaceViewModel

class MainActivity : ComponentActivity() {
    private val viewModel: WorkspaceViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            val state by viewModel.state.collectAsState()
            OcEditorTheme(overrides = Entities.mergeTheme(state.mods)) {
                WorkspaceScreen(viewModel)
            }
        }
    }
}
