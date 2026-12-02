"""Load the local test page in an offscreen WebKitGTK view with an isolated profile."""
# SPDX-License-Identifier: GPL-3.0-only
import sys
from pathlib import Path

import gi

gi.require_version("Gtk", "3.0")
gi.require_version("WebKit2", "4.1")
from gi.repository import Gtk, WebKit2

url, profile = sys.argv[1:]
data = WebKit2.WebsiteDataManager(
    base_data_directory=str(Path(profile) / "data"),
    base_cache_directory=str(Path(profile) / "cache"),
)
context = WebKit2.WebContext.new_with_website_data_manager(data)
view = WebKit2.WebView.new_with_context(context)
window = Gtk.OffscreenWindow()
window.add(view)
window.show_all()
view.load_uri(url)
Gtk.main()
