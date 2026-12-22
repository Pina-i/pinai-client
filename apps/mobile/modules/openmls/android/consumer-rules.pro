# uniffi's Kotlin calls the Rust library through JNA, which finds methods and structures by name at run time:
# a release build's R8 would rename or drop them.
-dontwarn java.awt.**
-keep class com.sun.jna.** { *; }
-keep class * implements com.sun.jna.** { *; }
-keep class uniffi.openmls_native.** { *; }
