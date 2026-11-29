# Jape doesn't use reflection, serialization or JavaScript interfaces, so the default
# optimize rules plus the AndroidX consumer rules are enough.

# Keep line numbers so crash reports from Play Console can be de-obfuscated with mapping.txt.
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile
