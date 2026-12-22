"use client";
import { useTranslations } from "next-intl";

import { newItemId } from "@/components/landing/block-kit";
import {
  ImageField,
  ListEditor,
  SelectField,
  SwitchField,
  TextField,
  UrlField,
} from "@/components/landing/editor/fields";
import type { BlockEditorProps } from "../registry";
import type { ContactProps } from "./contact";
import { ContactShareAssets } from "./contact-share-assets";

type Phone = ContactProps["phones"][number];
type Email = ContactProps["emails"][number];

const PHONE_KINDS = ["mobile", "work", "home", "fax", "other"] as const;
const EMAIL_KINDS = ["work", "home", "other"] as const;

export function ContactEditor({
  value,
  onChange,
  context,
}: BlockEditorProps<ContactProps>) {
  const t = useTranslations("app.dashboard.pages.blockEditors.contactEditor");
  const phoneOptions = PHONE_KINDS.map((kind) => ({
    value: kind,
    label: t(`phoneKinds.${kind}`),
  }));
  const emailOptions = EMAIL_KINDS.map((kind) => ({
    value: kind,
    label: t(`emailKinds.${kind}`),
  }));
  const set = (patch: Partial<ContactProps>) =>
    onChange({ ...value, ...patch });
  const setAddress = (patch: Partial<ContactProps["address"]>) =>
    set({ address: { ...value.address, ...patch } });

  return (
    <div className="space-y-4">
      <ImageField
        label={t("photo")}
        onChange={(photo) => set({ photo })}
        value={value.photo}
      />
      <ImageField
        hint={t("optionalWidePhotoAcrossThe")}
        label={t("coverImage")}
        onChange={(cover) => set({ cover })}
        value={value.cover}
      />
      <div className="grid grid-cols-2 gap-3">
        <TextField
          autoComplete="given-name"
          label={t("firstName")}
          maxLength={60}
          onChange={(firstName) => set({ firstName })}
          value={value.firstName}
        />
        <TextField
          autoComplete="family-name"
          label={t("lastName")}
          maxLength={60}
          onChange={(lastName) => set({ lastName })}
          value={value.lastName}
        />
        <TextField
          label={t("jobTitle")}
          maxLength={100}
          onChange={(jobTitle) => set({ jobTitle })}
          value={value.jobTitle}
        />
        <TextField
          label={t("company")}
          maxLength={100}
          onChange={(company) => set({ company })}
          value={value.company}
        />
      </div>
      <TextField
        label={t("bio")}
        maxLength={500}
        multiline
        onChange={(bio) => set({ bio })}
        value={value.bio}
      />

      <ListEditor<Phone>
        addLabel={t("addPhone")}
        create={() => ({
          id: newItemId(),
          type: "mobile",
          number: "",
          whatsapp: false,
        })}
        itemLabel={(item, index) =>
          item.number || t("phoneN", { n: String(index + 1) })
        }
        items={value.phones}
        label={t("phones")}
        max={5}
        onChange={(phones) => set({ phones })}
        renderItem={(item, update) => (
          <>
            <div className="grid grid-cols-[7rem_1fr] gap-2">
              <SelectField
                label={t("type")}
                onChange={(type) => update({ type })}
                options={phoneOptions}
                value={item.type}
              />
              <TextField
                inputMode="tel"
                label={t("number")}
                maxLength={32}
                onChange={(number) => update({ number })}
                placeholder="+1 555 0100"
                type="tel"
                value={item.number}
              />
            </div>
            <SwitchField
              checked={item.whatsapp}
              label={t("reachableOnWhatsapp")}
              onChange={(whatsapp) => update({ whatsapp })}
            />
          </>
        )}
      />

      <ListEditor<Email>
        addLabel={t("addEmail")}
        create={() => ({ id: newItemId(), type: "work", address: "" })}
        itemLabel={(item, index) =>
          item.address || t("emailN", { n: String(index + 1) })
        }
        items={value.emails}
        label={t("emails")}
        max={5}
        onChange={(emails) => set({ emails })}
        renderItem={(item, update) => (
          <div className="grid grid-cols-[7rem_1fr] gap-2">
            <SelectField
              label={t("type")}
              onChange={(type) => update({ type })}
              options={emailOptions}
              value={item.type}
            />
            <TextField
              inputMode="email"
              label={t("address")}
              maxLength={254}
              onChange={(address) => update({ address })}
              placeholder={t("nameExampleCom")}
              type="email"
              value={item.address}
            />
          </div>
        )}
      />

      <UrlField
        label={t("website")}
        onChange={(website) => set({ website })}
        value={value.website}
      />

      <fieldset className="space-y-3">
        <legend className="mb-1.5 text-xs font-medium">{t("address")}</legend>
        <TextField
          autoComplete="street-address"
          label={t("street")}
          maxLength={200}
          onChange={(street) => setAddress({ street })}
          value={value.address.street}
        />
        <div className="grid grid-cols-2 gap-3">
          <TextField
            label={t("city")}
            maxLength={100}
            onChange={(city) => setAddress({ city })}
            value={value.address.city}
          />
          <TextField
            label={t("postalCode")}
            maxLength={20}
            onChange={(postalCode) => setAddress({ postalCode })}
            value={value.address.postalCode}
          />
          <TextField
            label={t("stateRegion")}
            maxLength={100}
            onChange={(region) => setAddress({ region })}
            value={value.address.region}
          />
          <TextField
            label={t("country")}
            maxLength={100}
            onChange={(country) => setAddress({ country })}
            value={value.address.country}
          />
        </div>
      </fieldset>

      <SwitchField
        checked={value.showSave}
        hint={t("visitorsDownloadAVcardVcf")}
        label={t("saveContactButton")}
        onChange={(showSave) => set({ showSave })}
      />
      <SwitchField
        checked={value.showShare}
        label={t("shareButton")}
        onChange={(showShare) => set({ showShare })}
      />
      <SwitchField
        checked={value.exchange}
        hint={t("exchangeHint")}
        label={t("exchangeButton")}
        onChange={(exchange) => set({ exchange })}
      />
      <ContactShareAssets
        contact={value}
        shareUrl={context.shareUrl ?? null}
        theme={context.theme}
      />
    </div>
  );
}
