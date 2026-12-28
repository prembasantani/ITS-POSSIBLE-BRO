import React from 'react';
import {Linking, ScrollView, StyleSheet, Text, View} from 'react-native';
import Markdown, {type RenderRules} from 'react-native-markdown-display';
import {colors, markdownStyles} from '../theme';

// Code blocks scroll sideways instead of wrapping, so code stays readable on a phone.
const rules: RenderRules = {
  fence: node => (
    <ScrollView
      key={node.key}
      horizontal
      style={styles.codeScroll}
      contentContainerStyle={styles.codeContent}>
      <Text style={markdownStyles.fence} selectable>
        {node.content.replace(/\n$/, '')}
      </Text>
    </ScrollView>
  ),
  code_block: node => (
    <ScrollView key={node.key} horizontal style={styles.codeScroll}>
      <Text style={markdownStyles.code_block} selectable>
        {node.content.replace(/\n$/, '')}
      </Text>
    </ScrollView>
  ),
  table: (node, children) => (
    <ScrollView key={node.key} horizontal>
      <View style={styles.table}>{children}</View>
    </ScrollView>
  ),
};

export function MarkdownView({children}: {children: string}) {
  return (
    <Markdown
      style={markdownStyles}
      rules={rules}
      onLinkPress={url => {
        Linking.openURL(url);
        return false;
      }}>
      {children}
    </Markdown>
  );
}

const styles = StyleSheet.create({
  codeScroll: {
    backgroundColor: colors.code,
    borderRadius: 8,
    marginVertical: 8,
  },
  codeContent: {minWidth: '100%'},
  table: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    borderRadius: 4,
    marginVertical: 8,
  },
});
