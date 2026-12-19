import { useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Alert,
  ActivityIndicator,
} from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { authApi, meetingsApi } from '../../lib/api';
import { NOTES_LANGUAGES, normalizeCode, withStored } from '../../lib/languages';
import { useTheme, makeStyles, type Colors } from '../../theme';

const MEETING_TYPES = [
  'Business Meeting',
  '1-on-1',
  'Interview',
  'Team Standup',
  'Client Meeting',
  'Lecture / Class',
  'Church / Community',
  'General Note',
];

type PlatformOption = {
  value: string;
  label: string;
  requiresLink: boolean;
  placeholder?: string;
};

const PLATFORMS: PlatformOption[] = [
  { value: 'in-person', label: 'In-person / Room', requiresLink: false },
  { value: 'google-meet', label: 'Google Meet', requiresLink: true, placeholder: 'https://meet.google.com/xxx-xxxx-xxx' },
  { value: 'zoom', label: 'Zoom', requiresLink: true, placeholder: 'https://zoom.us/j/00000000000' },
  { value: 'microsoft-teams', label: 'Microsoft Teams', requiresLink: true, placeholder: 'https://teams.microsoft.com/l/meetup-join/...' },
  { value: 'webex', label: 'Cisco Webex', requiresLink: true, placeholder: 'https://yourcompany.webex.com/meet/username' },
  { value: 'phone', label: 'Phone Call', requiresLink: false },
  { value: 'whatsapp', label: 'WhatsApp', requiresLink: false },
  { value: 'telegram', label: 'Telegram', requiresLink: false },
  { value: 'other', label: 'Other', requiresLink: false },
];

export default function NewMeetingScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const styles = createStyles(colors);
  const [title, setTitle] = useState('');
  const [meetingType, setMeetingType] = useState('Business Meeting');
  const [outputLanguage, setOutputLanguage] = useState('en');
  const [platform, setPlatform] = useState('in-person');
  const [meetingLink, setMeetingLink] = useState('');
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    let active = true;
    authApi.getProfile()
      .then((res) => {
        const saved = normalizeCode(res.data?.profile?.output_language);
        if (active && saved) setOutputLanguage(saved);
      })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  const selectedPlatform = PLATFORMS.find((p) => p.value === platform) ?? PLATFORMS[0];

  const handleCreateAndRecord = async () => {
    if (!title.trim()) {
      Alert.alert('Required Field', 'Please enter a title for the meeting.');
      return;
    }

    if (selectedPlatform.requiresLink && !meetingLink.trim()) {
      Alert.alert(
        'Meeting Link Required',
        `Paste the ${selectedPlatform.label} link so the meeting can be joined.`,
      );
      return;
    }

    setCreating(true);
    try {
      const res = await meetingsApi.create({
        title: title.trim(),
        meetingType,
        outputLanguage,
        platform,
        meetingLink: selectedPlatform.requiresLink ? meetingLink.trim() : undefined,
      });

      router.replace(`/record/${res.data.id}?title=${encodeURIComponent(title.trim())}`);
    } catch (err: any) {
      Alert.alert('Error', err.response?.data?.error || 'Failed to create meeting');
      setCreating(false);
    }
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.contentContainer}>
      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Meeting Setup</Text>

        <View style={styles.formGroup}>
          <Text style={styles.label}>Meeting Title</Text>
          <TextInput
            style={styles.input}
            placeholder="e.g. Q4 Strategy Review"
            placeholderTextColor={colors.textMuted}
            value={title}
            onChangeText={setTitle}
            autoFocus
          />
        </View>

        <View style={styles.formGroup}>
          <Text style={styles.label}>Meeting Platform</Text>
          <View style={styles.chipsContainer}>
            {PLATFORMS.map((p) => {
              const isSelected = platform === p.value;
              return (
                <TouchableOpacity
                  key={p.value}
                  style={[styles.chip, isSelected && styles.chipSelected]}
                  onPress={() => {
                    setPlatform(p.value);
                    setMeetingLink('');
                  }}
                >
                  <Text style={[styles.chipText, isSelected && styles.chipTextSelected]}>
                    {p.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
          <Text style={styles.platformHint}>
            {selectedPlatform.requiresLink
              ? 'Paste the invitation link to join. Audio is recorded on this device.'
              : 'Recording starts immediately on this device. No link required.'}
          </Text>
        </View>

        {selectedPlatform.requiresLink && (
          <View style={styles.formGroup}>
            <Text style={styles.label}>{selectedPlatform.label} Link</Text>
            <TextInput
              style={styles.input}
              placeholder={selectedPlatform.placeholder}
              placeholderTextColor={colors.textMuted}
              value={meetingLink}
              onChangeText={setMeetingLink}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
            />
          </View>
        )}

        <View style={styles.formGroup}>
          <Text style={styles.label}>Meeting Type</Text>
          <View style={styles.chipsContainer}>
            {MEETING_TYPES.map((type) => {
              const isSelected = meetingType === type;
              return (
                <TouchableOpacity
                  key={type}
                  style={[styles.chip, isSelected && styles.chipSelected]}
                  onPress={() => setMeetingType(type)}
                >
                  <Text style={[styles.chipText, isSelected && styles.chipTextSelected]}>
                    {type}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>

        <View style={styles.formGroup}>
          <Text style={styles.label}>Notes Language</Text>
          <View style={styles.languagesContainer}>
            {withStored(NOTES_LANGUAGES, outputLanguage).map((lang) => {
              const isSelected = outputLanguage === lang.code;
              return (
                <TouchableOpacity
                  key={lang.code}
                  style={[styles.langChip, isSelected && styles.langChipSelected]}
                  onPress={() => setOutputLanguage(lang.code)}
                >
                  <Text style={[styles.langText, isSelected && styles.langTextSelected]}>
                    {lang.label}
                  </Text>
                  {isSelected && (
                    <Ionicons name="checkmark-circle" size={16} color={colors.primary} />
                  )}
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
      </View>

      <TouchableOpacity
        style={styles.startButton}
        onPress={handleCreateAndRecord}
        disabled={creating}
        activeOpacity={0.85}
      >
        {creating ? (
          <ActivityIndicator color={colors.onPrimary} />
        ) : (
          <View style={styles.buttonContent}>
            <Ionicons name="mic" size={20} color={colors.onPrimary} />
            <Text style={styles.startButtonText}>
              {selectedPlatform.requiresLink ? 'Join & Start Recording' : 'Start Recording'}
            </Text>
          </View>
        )}
      </TouchableOpacity>
    </ScrollView>
  );
}

const createStyles = makeStyles((colors: Colors) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: colors.background,
    },
    contentContainer: {
      padding: 16,
      paddingBottom: 40,
    },
    card: {
      backgroundColor: colors.card,
      borderRadius: 12,
      padding: 16,
      borderWidth: 1,
      borderColor: colors.border,
      marginBottom: 20,
    },
    sectionTitle: {
      fontSize: 16,
      fontWeight: '700',
      color: colors.text,
      marginBottom: 16,
    },
    formGroup: {
      marginBottom: 18,
    },
    label: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.text,
      marginBottom: 8,
    },
    input: {
      backgroundColor: colors.inputBg,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 8,
      paddingHorizontal: 12,
      paddingVertical: 12,
      fontSize: 15,
      color: colors.text,
    },
    chipsContainer: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    platformHint: {
      fontSize: 12,
      color: colors.textMuted,
      marginTop: 8,
      lineHeight: 17,
    },
    chip: {
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 20,
      backgroundColor: colors.inputBg,
      borderWidth: 1,
      borderColor: colors.border,
    },
    chipSelected: {
      backgroundColor: colors.primarySoft,
      borderColor: colors.primary,
    },
    chipText: {
      fontSize: 13,
      color: colors.textMuted,
    },
    chipTextSelected: {
      color: colors.primary,
      fontWeight: '600',
    },
    languagesContainer: {
      gap: 8,
    },
    langChip: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderRadius: 8,
      backgroundColor: colors.inputBg,
      borderWidth: 1,
      borderColor: colors.border,
    },
    langChipSelected: {
      backgroundColor: colors.primarySoft,
      borderColor: colors.primary,
    },
    langText: {
      fontSize: 14,
      color: colors.text,
    },
    langTextSelected: {
      color: colors.primary,
      fontWeight: '600',
    },
    startButton: {
      backgroundColor: colors.primary,
      paddingVertical: 16,
      borderRadius: 10,
      alignItems: 'center',
    },
    buttonContent: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    startButtonText: {
      color: colors.onPrimary,
      fontSize: 16,
      fontWeight: '700',
    },
  }),
);
